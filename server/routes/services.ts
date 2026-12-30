import { Hono } from 'hono';
import type { Store } from '../db.ts';
import { checkServices, type ListContainers } from '../health.ts';

export function serviceRoutes(store: Store, list?: ListContainers) {
  const app = new Hono();
  app.get('/', async (c) => c.json(await store.listServices()));
  app.post('/', async (c) => c.json(await store.addService(await c.req.json<any>()), 201));
  app.post('/check', async (c) => {
    await checkServices(store, list);
    return c.json(await store.listServices());
  });
  app.patch('/:id', async (c) => c.json(await store.updateService(Number(c.req.param('id')), await c.req.json<any>())));
  app.delete('/:id', async (c) => {
    await store.deleteService(Number(c.req.param('id')));
    return c.json({ ok: true });
  });
  return app;
}
