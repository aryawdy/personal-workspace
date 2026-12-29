import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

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
  status: 'up' | 'down' | 'unknown'; latency_ms: number | null; checked_at: string | null;
};
export type ServiceInput = { name: string; url?: string; host?: string; tags?: string; notes?: string };
export type ToolUse = { name: string; summary: string };
export type Message = { id: number; role: 'user' | 'assistant'; content: string; tools: ToolUse[]; created_at: string };
export type Conversation = { id: number; title: string; session_id: string | null; updated_at: string };

export class NotFound extends Error {}
export class Conflict extends Error {}
export class Invalid extends Error {}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS pages (
  id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES pages(id), section TEXT NOT NULL,
  title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS revisions (
  id INTEGER PRIMARY KEY, page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  title TEXT NOT NULL, content TEXT NOT NULL, replaced_by TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS boards (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS columns (
  id INTEGER PRIMARY KEY, board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  name TEXT NOT NULL, position INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS cards (
  id INTEGER PRIMARY KEY, column_id INTEGER NOT NULL REFERENCES columns(id) ON DELETE CASCADE,
  title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL DEFAULT '', host TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'unknown',
  latency_ms INTEGER, checked_at TEXT);
CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, session_id TEXT, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY, conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL, content TEXT NOT NULL, tools TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL);
`;

const now = () => new Date().toISOString();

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

export type Store = ReturnType<typeof openStore>;

export function openStore(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);

  const all = <T>(sql: string, ...args: (string | number | null)[]) => db.prepare(sql).all(...args).map((r) => ({ ...r })) as T[];
  const get = <T>(sql: string, ...args: (string | number | null)[]) => all<T>(sql, ...args)[0];
  const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
  const insert = (sql: string, ...args: (string | number | null)[]) => Number(run(sql, ...args).lastInsertRowid);

  function tx<T>(fn: () => T): T {
    db.exec('BEGIN');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function must<T>(row: T | undefined, what: string): T {
    if (!row) throw new NotFound(`${what} not found`);
    return row;
  }

  // ---- settings
  const setting = (key: string, create: () => string): string => {
    const row = get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key);
    if (row) return row.value;
    const value = create();
    run('INSERT INTO settings (key, value) VALUES (?, ?)', key, value);
    return value;
  };

  // ---- pages
  const listPages = () => all<PageSummary>('SELECT id, parent_id, section, title, version, updated_at FROM pages ORDER BY title COLLATE NOCASE');
  const getPage = (id: number) => must(get<Page>('SELECT * FROM pages WHERE id = ?', id), 'Page');

  function createPage(input: { title: string; section: Section; content?: string; parent_id?: number | null }): Page {
    if (!SECTIONS.includes(input.section)) throw new Invalid(`section must be one of ${SECTIONS.join(', ')}`);
    const parent = input.parent_id ?? null;
    // A child always lives in its parent's section.
    const section = parent === null ? input.section : getPage(parent).section;
    const id = insert('INSERT INTO pages (parent_id, section, title, content, updated_at) VALUES (?, ?, ?, ?, ?)',
      parent, section, required(input.title, 'Title'), input.content ?? '', now());
    return getPage(id);
  }

  function updatePage(id: number, change: { title?: string; content?: string; version?: number }, author: Author): Page {
    return tx(() => {
      const page = getPage(id);
      if (change.version !== undefined && change.version !== page.version) {
        throw new Conflict('The page changed since you opened it');
      }
      const title = change.title === undefined ? page.title : required(change.title, 'Title');
      const content = change.content ?? page.content;
      if (title === page.title && content === page.content) return page;
      run('INSERT INTO revisions (page_id, title, content, replaced_by, created_at) VALUES (?, ?, ?, ?, ?)',
        id, page.title, page.content, author, now());
      run('UPDATE pages SET title = ?, content = ?, version = version + 1, updated_at = ? WHERE id = ?', title, content, now(), id);
      return getPage(id);
    });
  }

  function deletePage(id: number): void {
    tx(() => {
      const page = getPage(id);
      run('UPDATE pages SET parent_id = ? WHERE parent_id = ?', page.parent_id, id);
      run('DELETE FROM pages WHERE id = ?', id);
    });
  }

  function searchPages(query: string) {
    const like = `%${query.replace(/[\\%_]/g, '\\$&')}%`;
    return all<Page>(`SELECT * FROM pages WHERE title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\' ORDER BY updated_at DESC LIMIT 30`, like, like)
      .map(({ content, ...page }) => {
        const at = Math.max(0, content.toLowerCase().indexOf(query.toLowerCase()) - 60);
        return { ...page, snippet: content.slice(at, at + 160) };
      });
  }

  const listRevisions = (pageId: number) => all<Revision>('SELECT * FROM revisions WHERE page_id = ? ORDER BY id DESC LIMIT 50', pageId);

  function restoreRevision(pageId: number, revisionId: number): Page {
    const revision = must(get<Revision>('SELECT * FROM revisions WHERE id = ? AND page_id = ?', revisionId, pageId), 'Revision');
    return updatePage(pageId, { title: revision.title, content: revision.content }, 'you');
  }

  // ---- boards
  const listBoards = () => all<Board>('SELECT * FROM boards ORDER BY name COLLATE NOCASE');

  function getBoard(id: number): Board & { columns: Column[] } {
    const board = must(get<Board>('SELECT * FROM boards WHERE id = ?', id), 'Board');
    const columns = all<Omit<Column, 'cards'>>('SELECT * FROM columns WHERE board_id = ? ORDER BY position, id', id)
      .map((column) => ({ ...column, cards: all<Card>('SELECT * FROM cards WHERE column_id = ? ORDER BY position, id', column.id) }));
    return { ...board, columns };
  }

  function createBoard(name: string) {
    return tx(() => {
      const id = insert('INSERT INTO boards (name) VALUES (?)', required(name, 'Name'));
      ['To do', 'Doing', 'Done'].forEach((column, i) => insert('INSERT INTO columns (board_id, name, position) VALUES (?, ?, ?)', id, column, i));
      return getBoard(id);
    });
  }

  const deleteBoard = (id: number) => { run('DELETE FROM boards WHERE id = ?', id); };
  const getColumn = (id: number) => must(get<Column>('SELECT * FROM columns WHERE id = ?', id), 'Column');
  const getCard = (id: number) => must(get<Card>('SELECT * FROM cards WHERE id = ?', id), 'Card');
  const cardCount = (columnId: number) => get<{ n: number }>('SELECT COUNT(*) AS n FROM cards WHERE column_id = ?', columnId)!.n;

  function addColumn(boardId: number, name: string) {
    getBoard(boardId);
    const position = get<{ n: number }>('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM columns WHERE board_id = ?', boardId)!.n;
    return insert('INSERT INTO columns (board_id, name, position) VALUES (?, ?, ?)', boardId, required(name, 'Name'), position);
  }

  function addCard(columnId: number, title: string, body = ''): Card {
    getColumn(columnId);
    return getCard(insert('INSERT INTO cards (column_id, title, body, position) VALUES (?, ?, ?, ?)',
      columnId, required(title, 'Title'), body, cardCount(columnId)));
  }

  function updateCard(id: number, change: { title?: string; body?: string; column_id?: number; position?: number }): Card {
    return tx(() => {
      const card = getCard(id);
      const title = change.title === undefined ? card.title : required(change.title, 'Title');
      run('UPDATE cards SET title = ?, body = ? WHERE id = ?', title, change.body ?? card.body, id);
      if (change.column_id !== undefined || change.position !== undefined) {
        const target = change.column_id ?? card.column_id;
        if (getColumn(target).board_id !== getColumn(card.column_id).board_id) throw new Invalid('Cards cannot move between boards');
        const order = all<Card>('SELECT * FROM cards WHERE column_id = ? AND id != ? ORDER BY position, id', target, id).map((c) => c.id);
        const at = Math.max(0, Math.min(change.position ?? order.length, order.length));
        order.splice(at, 0, id);
        order.forEach((cardId, i) => run('UPDATE cards SET column_id = ?, position = ? WHERE id = ?', target, i, cardId));
      }
      return getCard(id);
    });
  }

  const deleteCard = (id: number) => { run('DELETE FROM cards WHERE id = ?', id); };

  // ---- services
  const listServices = () => all<Service>('SELECT * FROM services ORDER BY name COLLATE NOCASE');
  const getService = (id: number) => must(get<Service>('SELECT * FROM services WHERE id = ?', id), 'Service');

  function addService(input: ServiceInput): Service {
    return getService(insert('INSERT INTO services (name, url, host, tags, notes) VALUES (?, ?, ?, ?, ?)',
      required(input.name, 'Name'), checkUrl(input.url ?? ''), input.host ?? '', input.tags ?? '', input.notes ?? ''));
  }

  function updateService(id: number, change: Partial<ServiceInput>): Service {
    const old = getService(id);
    const url = checkUrl(change.url ?? old.url);
    run('UPDATE services SET name = ?, url = ?, host = ?, tags = ?, notes = ? WHERE id = ?',
      required(change.name ?? old.name, 'Name'), url, change.host ?? old.host, change.tags ?? old.tags, change.notes ?? old.notes, id);
    if (url !== old.url) run(`UPDATE services SET status = 'unknown', latency_ms = NULL, checked_at = NULL WHERE id = ?`, id);
    return getService(id);
  }

  const deleteService = (id: number) => { run('DELETE FROM services WHERE id = ?', id); };
  const setServiceStatus = (id: number, url: string, status: 'up' | 'down', latency: number | null) => {
    // The URL check drops a result for an address that was edited mid-request.
    run('UPDATE services SET status = ?, latency_ms = ?, checked_at = ? WHERE id = ? AND url = ?', status, latency, now(), id, url);
  };

  // ---- chat
  const listConversations = () => all<Conversation>('SELECT * FROM conversations ORDER BY updated_at DESC');
  const getConversation = (id: number) => must(get<Conversation>('SELECT * FROM conversations WHERE id = ?', id), 'Conversation');
  const createConversation = (title: string) =>
    getConversation(insert('INSERT INTO conversations (title, updated_at) VALUES (?, ?)', title.trim().slice(0, 60) || 'New chat', now()));
  const deleteConversation = (id: number) => { run('DELETE FROM conversations WHERE id = ?', id); };
  const setSession = (id: number, sessionId: string) => { run('UPDATE conversations SET session_id = ? WHERE id = ?', sessionId, id); };
  const listMessages = (conversationId: number) =>
    all<Omit<Message, 'tools'> & { tools: string }>('SELECT * FROM messages WHERE conversation_id = ? ORDER BY id', conversationId)
      .map((m) => ({ ...m, tools: JSON.parse(m.tools) as ToolUse[] }));
  function addMessage(conversationId: number, role: 'user' | 'assistant', content: string, tools: ToolUse[] = []) {
    run('INSERT INTO messages (conversation_id, role, content, tools, created_at) VALUES (?, ?, ?, ?, ?)',
      conversationId, role, content, JSON.stringify(tools), now());
    run('UPDATE conversations SET updated_at = ? WHERE id = ?', now(), conversationId);
  }

  return {
    close: () => db.close(),
    setting, listPages, getPage, createPage, updatePage, deletePage, searchPages, listRevisions, restoreRevision,
    listBoards, getBoard, createBoard, deleteBoard, addColumn, addCard, updateCard, deleteCard,
    listServices, getService, addService, updateService, deleteService, setServiceStatus,
    listConversations, getConversation, createConversation, deleteConversation, setSession, listMessages, addMessage,
  };
}
