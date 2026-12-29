import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { SECTIONS, type Store } from '../db.ts';

type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };

function reply(work: () => unknown): Promise<Result> {
  try {
    return Promise.resolve({ content: [{ type: 'text', text: JSON.stringify(work()) }] });
  } catch (error) {
    return Promise.resolve({ content: [{ type: 'text', text: (error as Error).message }], isError: true });
  }
}

const id = z.number().int().positive();
const section = z.enum(SECTIONS);
const serviceFields = {
  url: z.string().optional().describe('http:// or https:// address'),
  host: z.string().optional().describe('Machine or VM it runs on'),
  tags: z.string().optional().describe('Comma separated'),
  notes: z.string().optional(),
};

/** Workspace access for Claude. Deliberately has no delete tools. */
export function workspaceTools(store: Store) {
  return [
    tool('list_pages', 'List every page with its id, section, parent and title.', {}, () => reply(store.listPages)),
    tool('search_pages', 'Find pages whose title or content contains the text.', { query: z.string().min(1) },
      ({ query }) => reply(() => store.searchPages(query))),
    tool('read_page', 'Read one page, including its Markdown content.', { page_id: id },
      ({ page_id }) => reply(() => store.getPage(page_id))),
    tool('create_page', 'Create a Markdown page.',
      { title: z.string(), section, content: z.string(), parent_id: id.optional() },
      (input) => reply(() => {
        const { content: _content, ...page } = store.createPage(input);
        return page;
      })),
    tool('update_page', 'Change a page. `content` replaces the whole body, so read the page first. The previous version is kept.',
      { page_id: id, title: z.string().optional(), content: z.string().optional() },
      ({ page_id, ...change }) => reply(() => {
        const { content: _content, ...page } = store.updatePage(page_id, change, 'claude');
        return page;
      })),
    tool('list_boards', 'List kanban boards.', {}, () => reply(store.listBoards)),
    tool('read_board', 'Read a board with its columns and cards.', { board_id: id },
      ({ board_id }) => reply(() => store.getBoard(board_id))),
    tool('create_board', 'Create a board with To do, Doing and Done columns.', { name: z.string() },
      ({ name }) => reply(() => store.createBoard(name))),
    tool('add_card', 'Add a card to a column.', { column_id: id, title: z.string(), body: z.string().optional() },
      ({ column_id, title, body }) => reply(() => store.addCard(column_id, title, body))),
    tool('update_card', 'Edit a card or move it to another column of the same board.',
      { card_id: id, title: z.string().optional(), body: z.string().optional(), column_id: id.optional() },
      ({ card_id, ...change }) => reply(() => store.updateCard(card_id, change))),
    tool('list_services', 'List homelab services with their up/down status.', {}, () => reply(store.listServices)),
    tool('add_service', 'Add a homelab service to the catalog.', { name: z.string(), ...serviceFields },
      (input) => reply(() => store.addService(input))),
    tool('update_service', 'Change a homelab service entry.', { service_id: id, name: z.string().optional(), ...serviceFields },
      ({ service_id, ...change }) => reply(() => store.updateService(service_id, change))),
  ];
}

export function workspaceServer(store: Store) {
  return createSdkMcpServer({ name: 'workspace', version: '1.0.0', tools: workspaceTools(store) });
}
