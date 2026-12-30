import { Hono } from 'hono';
import type { Store } from '../db.ts';
import { TEMPLATES } from '../templates.ts';

export function pageRoutes(store: Store) {
  const app = new Hono();
  app.get('/', async (c) => c.json(await store.listPages()));
  app.get('/templates', async (c) => c.json(Object.entries(TEMPLATES).map(([key, t]) => ({ key, label: t.label }))));
  app.get('/search', async (c) => c.json(await store.searchPages(c.req.query('q') ?? '')));
  app.post('/', async (c) => {
    const { template, ...input } = await c.req.json<any>();
    return c.json(await store.createPage({ ...input, content: TEMPLATES[template]?.content ?? '' }), 201);
  });
  app.get('/:id', async (c) => c.json(await store.getPage(Number(c.req.param('id')))));
  app.put('/:id', async (c) => c.json(await store.updatePage(Number(c.req.param('id')), await c.req.json<any>(), 'you')));
  app.delete('/:id', async (c) => {
    await store.deletePage(Number(c.req.param('id')));
    return c.json({ ok: true });
  });
  app.get('/:id/revisions', async (c) => c.json(await store.listRevisions(Number(c.req.param('id')))));
  app.post('/:id/revisions/:revision/restore', async (c) =>
    c.json(await store.restoreRevision(Number(c.req.param('id')), Number(c.req.param('revision')))));
  return app;
}
