import { Hono } from 'hono';
import type { Store } from '../db.ts';
import { TEMPLATES } from '../templates.ts';

export function pageRoutes(store: Store) {
  const app = new Hono();
  app.get('/', (c) => c.json(store.listPages()));
  app.get('/templates', (c) => c.json(Object.entries(TEMPLATES).map(([key, t]) => ({ key, label: t.label }))));
  app.get('/search', (c) => c.json(store.searchPages(c.req.query('q') ?? '')));
  app.post('/', async (c) => {
    const { template, ...input } = await c.req.json<any>();
    return c.json(store.createPage({ ...input, content: TEMPLATES[template]?.content ?? '' }), 201);
  });
  app.get('/:id', (c) => c.json(store.getPage(Number(c.req.param('id')))));
  app.put('/:id', async (c) => c.json(store.updatePage(Number(c.req.param('id')), await c.req.json<any>(), 'you')));
  app.delete('/:id', (c) => {
    store.deletePage(Number(c.req.param('id')));
    return c.json({ ok: true });
  });
  app.get('/:id/revisions', (c) => c.json(store.listRevisions(Number(c.req.param('id')))));
  app.post('/:id/revisions/:revision/restore', (c) =>
    c.json(store.restoreRevision(Number(c.req.param('id')), Number(c.req.param('revision')))));
  return app;
}
