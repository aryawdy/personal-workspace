import { Hono } from 'hono';
import type { Store } from '../db.ts';

export function boardRoutes(store: Store) {
  const app = new Hono();
  app.get('/', async (c) => c.json(await store.listBoards()));
  app.post('/', async (c) => c.json(await store.createBoard(String((await c.req.json<any>()).name ?? '')), 201));
  app.get('/:id', async (c) => c.json(await store.getBoard(Number(c.req.param('id')))));
  app.delete('/:id', async (c) => {
    await store.deleteBoard(Number(c.req.param('id')));
    return c.json({ ok: true });
  });
  app.post('/:id/columns', async (c) => {
    await store.addColumn(Number(c.req.param('id')), String((await c.req.json<any>()).name ?? ''));
    return c.json({ ok: true }, 201);
  });
  app.post('/columns/:id/cards', async (c) => {
    const { title, body } = await c.req.json<any>();
    return c.json(await store.addCard(Number(c.req.param('id')), String(title ?? ''), body), 201);
  });
  app.patch('/cards/:id', async (c) => c.json(await store.updateCard(Number(c.req.param('id')), await c.req.json<any>())));
  app.delete('/cards/:id', async (c) => {
    await store.deleteCard(Number(c.req.param('id')));
    return c.json({ ok: true });
  });
  return app;
}
