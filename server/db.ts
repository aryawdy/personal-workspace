import type { Database, Sql } from './postgres.ts';
import type { CommandCard } from './remote.ts';

export const SECTIONS = ['homelab', 'projects', 'game-design', 'other'] as const;
export type Section = (typeof SECTIONS)[number];
export type Author = 'you' | 'claude';

export type PageSummary = { id: number; parent_id: number | null; section: Section; title: string; version: number; updated_at: string };
export type Page = PageSummary & { content: string };
export type Revision = { id: number; page_id: number; title: string; content: string; replaced_by: Author; created_at: string };
export type Board = { id: number; name: string };
export type Card = { id: number; column_id: number; title: string; body: string; position: number };
export type Column = { id: number; board_id: number; name: string; position: number; cards: Card[] };
export type Service = {
  id: number; name: string; url: string; host: string; tags: string; notes: string;
  status: 'up' | 'warn' | 'down' | 'unknown'; latency_ms: number | null; checked_at: string | null; detail: string; on_server: boolean;
};
export type ServiceInput = { name: string; url?: string; host?: string; tags?: string; notes?: string };
export type ToolUse = { name: string; summary: string };
export type Message = { id: number; role: 'user' | 'assistant'; content: string; tools: ToolUse[]; commands: CommandCard[]; run_id: number | null; created_at: string };
export type Conversation = { id: number; title: string; session_id: string | null; server: boolean; updated_at: string };

/** What a step works on. `wait` is time spent waiting for your approval. */
export type StepKind = 'pages' | 'boards' | 'web' | 'homelab' | 'wait' | 'other';
export type Step = { id: string; kind: StepKind; name: string; summary: string; started_at: string; ended_at: string | null; failed: boolean };
export type RunStatus = 'running' | 'waiting' | 'done' | 'failed' | 'stopped';
/** One reply by Claude, from your message to its end. */
export type Run = {
  id: number; conversation_id: number; server: boolean; prompt: string; status: RunStatus; model: string; effort: string; error: string;
  steps: Step[]; input_tokens: number; output_tokens: number; started_at: string; ended_at: string | null;
};

export class NotFound extends Error {}
export class Conflict extends Error {}
export class Invalid extends Error {}

const ID = 'INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY';
const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  `CREATE TABLE IF NOT EXISTS pages (
    id ${ID}, parent_id INTEGER REFERENCES pages(id), section TEXT NOT NULL,
    title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS revisions (
    id ${ID}, page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    title TEXT NOT NULL, content TEXT NOT NULL, replaced_by TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS boards (id ${ID}, name TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS columns (
    id ${ID}, board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    name TEXT NOT NULL, position INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS cards (
    id ${ID}, column_id INTEGER NOT NULL REFERENCES columns(id) ON DELETE CASCADE,
    title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS services (
    id ${ID}, name TEXT NOT NULL, url TEXT NOT NULL DEFAULT '', host TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'unknown',
    latency_ms INTEGER, checked_at TIMESTAMPTZ)`,
  `CREATE TABLE IF NOT EXISTS conversations (
    id ${ID}, title TEXT NOT NULL, session_id TEXT, server BOOLEAN NOT NULL DEFAULT false,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS messages (
    id ${ID}, conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL, content TEXT NOT NULL, tools JSON NOT NULL DEFAULT '[]', commands JSON NOT NULL DEFAULT '[]',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS runs (
    id ${ID}, conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    prompt TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'running', model TEXT NOT NULL DEFAULT '', effort TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '', steps JSON NOT NULL DEFAULT '[]',
    input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
    started_at TIMESTAMPTZ NOT NULL DEFAULT now(), ended_at TIMESTAMPTZ)`,
  // Added after the first release.
  "ALTER TABLE services ADD COLUMN IF NOT EXISTS detail TEXT NOT NULL DEFAULT ''",
  'ALTER TABLE services ADD COLUMN IF NOT EXISTS on_server BOOLEAN NOT NULL DEFAULT false',
  'ALTER TABLE messages ADD COLUMN IF NOT EXISTS run_id INTEGER REFERENCES runs(id) ON DELETE SET NULL',
  'CREATE INDEX IF NOT EXISTS runs_conversation ON runs (conversation_id)',
  'CREATE INDEX IF NOT EXISTS revisions_page ON revisions (page_id)',
  'CREATE INDEX IF NOT EXISTS columns_board ON columns (board_id)',
  'CREATE INDEX IF NOT EXISTS cards_column ON cards (column_id)',
  'CREATE INDEX IF NOT EXISTS messages_conversation ON messages (conversation_id)',
];

function required(value: string, field: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new Invalid(`${field} is required`);
  return trimmed;
}

function checkUrl(url: string): string {
  if (!url) return '';
  if (!/^https?:\/\/[^\s]+$/i.test(url)) throw new Invalid('URL must start with http:// or https://');
  return url;
}

export type Store = Awaited<ReturnType<typeof openStore>>;

export async function openStore({ sql, transaction, close }: Database) {
  for (const statement of SCHEMA) await sql(statement);

  /** The first row, or NotFound. */
  async function one<T>(what: string, text: string, params: unknown[], q: Sql = sql): Promise<T> {
    const [row] = await q<T>(text, params);
    if (!row) throw new NotFound(`${what} not found`);
    return row;
  }
  const byId = <T>(what: string, table: string, id: number, q?: Sql) => one<T>(what, `SELECT * FROM ${table} WHERE id = $1`, [id], q);

  // ---- settings
  async function setting(key: string, create: () => string): Promise<string> {
    await sql('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT DO NOTHING', [key, create()]);
    return (await one<{ value: string }>('Setting', 'SELECT value FROM settings WHERE key = $1', [key])).value;
  }

  // ---- pages
  const listPages = () => sql<PageSummary>('SELECT id, parent_id, section, title, version, updated_at FROM pages ORDER BY lower(title), id');
  const getPage = (id: number) => byId<Page>('Page', 'pages', id);

  async function createPage(input: { title: string; section: Section; content?: string; parent_id?: number | null }): Promise<Page> {
    if (!SECTIONS.includes(input.section)) throw new Invalid(`section must be one of ${SECTIONS.join(', ')}`);
    const parent = input.parent_id ?? null;
    // A child always lives in its parent's section.
    const section = parent === null ? input.section : (await getPage(parent)).section;
    return one<Page>('Page', 'INSERT INTO pages (parent_id, section, title, content) VALUES ($1, $2, $3, $4) RETURNING *',
      [parent, section, required(input.title, 'Title'), input.content ?? '']);
  }

  function updatePage(id: number, change: { title?: string; content?: string; version?: number }, author: Author): Promise<Page> {
    return transaction(async (q) => {
      // Locked so that you and Claude saving at once cannot skip the version check.
      const page = await one<Page>('Page', 'SELECT * FROM pages WHERE id = $1 FOR UPDATE', [id], q);
      if (change.version !== undefined && change.version !== page.version) {
        throw new Conflict('The page changed since you opened it');
      }
      const title = change.title === undefined ? page.title : required(change.title, 'Title');
      const content = change.content ?? page.content;
      if (title === page.title && content === page.content) return page;
      await q('INSERT INTO revisions (page_id, title, content, replaced_by) VALUES ($1, $2, $3, $4)', [id, page.title, page.content, author]);
      return one<Page>('Page', 'UPDATE pages SET title = $1, content = $2, version = version + 1, updated_at = now() WHERE id = $3 RETURNING *',
        [title, content, id], q);
    });
  }

  function deletePage(id: number): Promise<void> {
    return transaction(async (q) => {
      const page = await one<Page>('Page', 'SELECT * FROM pages WHERE id = $1 FOR UPDATE', [id], q);
      await q('UPDATE pages SET parent_id = $1 WHERE parent_id = $2', [page.parent_id, id]);
      await q('DELETE FROM pages WHERE id = $1', [id]);
    });
  }

  async function searchPages(query: string) {
    const like = `%${query.replace(/[\\%_]/g, '\\$&')}%`;
    const pages = await sql<Page>('SELECT * FROM pages WHERE title ILIKE $1 OR content ILIKE $1 ORDER BY updated_at DESC LIMIT 30', [like]);
    return pages.map(({ content, ...page }) => {
      const at = Math.max(0, content.toLowerCase().indexOf(query.toLowerCase()) - 60);
      return { ...page, snippet: content.slice(at, at + 160) };
    });
  }

  const listRevisions = (pageId: number) => sql<Revision>('SELECT * FROM revisions WHERE page_id = $1 ORDER BY id DESC LIMIT 50', [pageId]);

  async function restoreRevision(pageId: number, revisionId: number): Promise<Page> {
    const { title, content } = await one<Revision>('Revision', 'SELECT * FROM revisions WHERE id = $1 AND page_id = $2', [revisionId, pageId]);
    return updatePage(pageId, { title, content }, 'you');
  }

  // ---- boards
  const listBoards = () => sql<Board>('SELECT * FROM boards ORDER BY lower(name), id');

  async function getBoard(id: number): Promise<Board & { columns: Column[] }> {
    const board = await byId<Board>('Board', 'boards', id);
    const columns = await sql<Omit<Column, 'cards'>>('SELECT * FROM columns WHERE board_id = $1 ORDER BY position, id', [id]);
    const cards = await sql<Card>(
      'SELECT cards.* FROM cards JOIN columns ON columns.id = cards.column_id WHERE columns.board_id = $1 ORDER BY cards.position, cards.id', [id]);
    return { ...board, columns: columns.map((column) => ({ ...column, cards: cards.filter((card) => card.column_id === column.id) })) };
  }

  async function createBoard(name: string) {
    const board = await transaction(async (q) => {
      const created = await one<Board>('Board', 'INSERT INTO boards (name) VALUES ($1) RETURNING *', [required(name, 'Name')], q);
      for (const [position, column] of ['To do', 'Doing', 'Done'].entries()) {
        await q('INSERT INTO columns (board_id, name, position) VALUES ($1, $2, $3)', [created.id, column, position]);
      }
      return created;
    });
    return getBoard(board.id);
  }

  const deleteBoard = async (id: number) => { await sql('DELETE FROM boards WHERE id = $1', [id]); };

  async function addColumn(boardId: number, name: string): Promise<void> {
    await byId<Board>('Board', 'boards', boardId);
    await sql('INSERT INTO columns (board_id, name, position) SELECT $1::int, $2::text, COALESCE(MAX(position), -1) + 1 FROM columns WHERE board_id = $1::int',
      [boardId, required(name, 'Name')]);
  }

  async function addCard(columnId: number, title: string, body = ''): Promise<Card> {
    await byId<Column>('Column', 'columns', columnId);
    return one<Card>('Card', `INSERT INTO cards (column_id, title, body, position)
      SELECT $1::int, $2::text, $3::text, COALESCE(MAX(position), -1) + 1 FROM cards WHERE column_id = $1::int RETURNING *`, [columnId, required(title, 'Title'), body]);
  }

  function updateCard(id: number, change: { title?: string; body?: string; column_id?: number; position?: number }): Promise<Card> {
    return transaction(async (q) => {
      // Locking the board makes simultaneous moves take turns.
      const board = await one<Board>('Card', `SELECT boards.* FROM boards JOIN columns ON columns.board_id = boards.id
        JOIN cards ON cards.column_id = columns.id WHERE cards.id = $1 FOR UPDATE OF boards`, [id], q);
      const card = await byId<Card>('Card', 'cards', id, q);
      const title = change.title === undefined ? card.title : required(change.title, 'Title');
      await q('UPDATE cards SET title = $1, body = $2 WHERE id = $3', [title, change.body ?? card.body, id]);
      if (change.column_id !== undefined || change.position !== undefined) {
        const target = await byId<Column>('Column', 'columns', change.column_id ?? card.column_id, q);
        if (target.board_id !== board.id) throw new Invalid('Cards cannot move between boards');
        const others = await q<Card>('SELECT * FROM cards WHERE column_id = $1 AND id <> $2 ORDER BY position, id', [target.id, id]);
        const order = others.map((c) => c.id);
        order.splice(Math.max(0, Math.min(change.position ?? order.length, order.length)), 0, id);
        for (const [position, cardId] of order.entries()) {
          await q('UPDATE cards SET column_id = $1, position = $2 WHERE id = $3', [target.id, position, cardId]);
        }
      }
      return byId<Card>('Card', 'cards', id, q);
    });
  }

  const deleteCard = async (id: number) => { await sql('DELETE FROM cards WHERE id = $1', [id]); };

  // ---- services
  const listServices = () => sql<Service>('SELECT * FROM services ORDER BY lower(name), id');
  const getService = (id: number) => byId<Service>('Service', 'services', id);

  async function addService(input: ServiceInput): Promise<Service> {
    return one<Service>('Service', 'INSERT INTO services (name, url, host, tags, notes) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [required(input.name, 'Name'), checkUrl(input.url ?? ''), input.host ?? '', input.tags ?? '', input.notes ?? '']);
  }

  async function updateService(id: number, change: Partial<ServiceInput>): Promise<Service> {
    const old = await getService(id);
    const url = checkUrl(change.url ?? old.url);
    // A new address has not been checked yet.
    const reset = url === old.url ? '' : ", status = 'unknown', latency_ms = NULL, checked_at = NULL, detail = ''";
    return one<Service>('Service', `UPDATE services SET name = $1, url = $2, host = $3, tags = $4, notes = $5${reset} WHERE id = $6 RETURNING *`,
      [required(change.name ?? old.name, 'Name'), url, change.host ?? old.host, change.tags ?? old.tags, change.notes ?? old.notes, id]);
  }

  const deleteService = async (id: number) => { await sql('DELETE FROM services WHERE id = $1', [id]); };
  const setServiceStatus = async (id: number, url: string, status: Service['status'], latency: number | null, detail = '', onServer = false) => {
    // The URL check drops a result for an address that was edited mid-request.
    await sql('UPDATE services SET status = $1, latency_ms = $2, detail = $3, on_server = $4, checked_at = now() WHERE id = $5 AND url = $6', [status, latency, detail, onServer, id, url]);
  };

  // ---- chat
  const listConversations = () => sql<Conversation>('SELECT * FROM conversations ORDER BY updated_at DESC');
  const getConversation = (id: number) => byId<Conversation>('Conversation', 'conversations', id);
  // Server mode is fixed when a chat is created, so a chat that has read web pages never gains a shell.
  const createConversation = (title: string, server = false) =>
    one<Conversation>('Conversation', 'INSERT INTO conversations (title, server) VALUES ($1, $2) RETURNING *',
      [title.trim().slice(0, 60) || 'New chat', server]);
  const deleteConversation = async (id: number) => { await sql('DELETE FROM conversations WHERE id = $1', [id]); };
  const setSession = async (id: number, sessionId: string) => {
    await sql('UPDATE conversations SET session_id = $1 WHERE id = $2', [sessionId, id]);
  };
  const listMessages = (conversationId: number) => sql<Message>('SELECT * FROM messages WHERE conversation_id = $1 ORDER BY id', [conversationId]);
  async function addMessage(conversationId: number, role: 'user' | 'assistant', content: string, tools: ToolUse[] = [], commands: CommandCard[] = [], runId: number | null = null) {
    await sql('INSERT INTO messages (conversation_id, role, content, tools, commands, run_id) VALUES ($1, $2, $3, $4, $5, $6)',
      [conversationId, role, content, JSON.stringify(tools), JSON.stringify(commands), runId]);
    await sql('UPDATE conversations SET updated_at = now() WHERE id = $1', [conversationId]);
  }

  // ---- runs
  async function createRun({ id, server }: Conversation, prompt: string, choice: { model?: string; effort?: string }): Promise<Run> {
    const run = await one<Omit<Run, 'server'>>('Run', 'INSERT INTO runs (conversation_id, prompt, model, effort, started_at) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [id, prompt.slice(0, 300), choice.model ?? '', choice.effort ?? '', new Date().toISOString()]);
    return { ...run, server };
  }
  const saveRun = async (run: Run) => {
    await sql('UPDATE runs SET status = $1, model = $2, error = $3, steps = $4, input_tokens = $5, output_tokens = $6, ended_at = $7 WHERE id = $8',
      [run.status, run.model, run.error, JSON.stringify(run.steps), run.input_tokens, run.output_tokens, run.ended_at, run.id]);
  };
  /** Newest first, 50 at a time. */
  const listRuns = (before = 2 ** 31 - 1) => sql<Run>(`SELECT runs.*, conversations.server FROM runs
    JOIN conversations ON conversations.id = runs.conversation_id WHERE runs.id < $1 ORDER BY runs.id DESC LIMIT 50`, [before]);
  /** For startup: nothing is working yet, so anything still marked as active was cut off. When it ended is not known. */
  const interruptRuns = async () => {
    await sql("UPDATE runs SET status = 'stopped', error = 'The website restarted during this run.' WHERE status IN ('running', 'waiting')");
  };

  return {
    close,
    setting, listPages, getPage, createPage, updatePage, deletePage, searchPages, listRevisions, restoreRevision,
    listBoards, getBoard, createBoard, deleteBoard, addColumn, addCard, updateCard, deleteCard,
    listServices, getService, addService, updateService, deleteService, setServiceStatus,
    listConversations, getConversation, createConversation, deleteConversation, setSession, listMessages, addMessage,
    createRun, saveRun, listRuns, interruptRuns,
  };
}
