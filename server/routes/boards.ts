import { Hono } from 'hono';
import type { Store } from '../db.ts';

export function boardRoutes(store: Store) {
  const app = new Hono();
  app.get('/', (c) => c.json(store.listBoards()));
  app.post('/', async (c) => c.json(store.createBoard(String((await c.req.json<any>()).name ?? '')), 201));
  app.get('/:id', (c) => c.json(store.getBoard(Number(c.req.param('id')))));
  app.delete('/:id', (c) => {
    store.deleteBoard(Number(c.req.param('id')));
    return c.json({ ok: true });
  });
  app.post('/:id/columns', async (c) => {
    store.addColumn(Number(c.req.param('id')), String((await c.req.json<any>()).name ?? ''));
    return c.json({ ok: true }, 201);
  });
  app.post('/columns/:id/cards', async (c) => {
    const { title, body } = await c.req.json<any>();
    return c.json(store.addCard(Number(c.req.param('id')), String(title ?? ''), body), 201);
  });
  app.patch('/cards/:id', async (c) => c.json(store.updateCard(Number(c.req.param('id')), await c.req.json<any>())));
  app.delete('/cards/:id', (c) => {
    store.deleteCard(Number(c.req.param('id')));
    return c.json({ ok: true });
  });
  return app;
}
