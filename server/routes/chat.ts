import { Hono } from 'hono';
import { parseChoice } from '../claude/models.ts';
import { Conflict, Invalid, NotFound, type Store } from '../db.ts';
import type { Runs } from '../runs.ts';

export function chatRoutes(store: Store, runs: Runs, serverMode: boolean) {
  const app = new Hono();

  app.get('/', async (c) => c.json(await store.listConversations()));
  app.post('/', async (c) => {
    const { title, server } = await c.req.json<any>();
    if (server && !serverMode) throw new Invalid('Server mode is not set up');
    return c.json(await store.createConversation(String(title ?? ''), Boolean(server)), 201);
  });
  app.post('/approvals/:id', async (c) => {
    const { approve } = await c.req.json<any>();
    if (!runs.decide(c.req.param('id'), approve === true)) throw new NotFound('This command is no longer waiting');
    return c.json({ ok: true });
  });
  app.get('/:id', async (c) => {
    const id = Number(c.req.param('id'));
    await store.getConversation(id);
    return c.json(await store.listMessages(id));
  });
  app.delete('/:id', async (c) => {
    const id = Number(c.req.param('id'));
    if (runs.isBusy(id)) throw new Conflict('Stop the run in this chat first');
    await store.deleteConversation(id);
    return c.json({ ok: true });
  });

  /** Starts a run and returns it. Progress arrives on /api/runs/events. */
  app.post('/:id/messages', async (c) => {
    const id = Number(c.req.param('id'));
    const { text, pageId, model, effort } = await c.req.json<any>();
    const prompt = String(text ?? '').trim();
    if (!prompt) throw new Invalid('Message is empty');
    const conversation = await store.getConversation(id);
    if (conversation.server && !serverMode) throw new Invalid('Server mode is no longer set up');
    const page = pageId ? await store.getPage(Number(pageId)) : null;
    return c.json(await runs.start(conversation, prompt, page, parseChoice({ model, effort })), 201);
  });

  return app;
}
