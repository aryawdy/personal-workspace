import { Hono } from 'hono';
import type { Store } from '../db.ts';
import { checkServices } from '../health.ts';

export function serviceRoutes(store: Store) {
  const app = new Hono();
  app.get('/', (c) => c.json(store.listServices()));
  app.post('/', async (c) => c.json(store.addService(await c.req.json<any>()), 201));
  app.post('/check', async (c) => {
    await checkServices(store);
    return c.json(store.listServices());
  });
  app.patch('/:id', async (c) => c.json(store.updateService(Number(c.req.param('id')), await c.req.json<any>())));
  app.delete('/:id', (c) => {
    store.deleteService(Number(c.req.param('id')));
    return c.json({ ok: true });
  });
  return app;
}
