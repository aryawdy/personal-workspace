import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { NotFound, type Store } from '../db.ts';
import type { RunEvent, Runs } from '../runs.ts';

export function runRoutes(store: Store, runs: Runs) {
  const app = new Hono();

  app.get('/', async (c) => c.json(await store.listRuns(Number(c.req.query('before')) || undefined)));

  app.get('/events', (c) => streamSSE(c, async (stream) => {
    const send = (event: RunEvent) => void stream.writeSSE({ data: JSON.stringify(event) }).catch(() => {});
    const unsubscribe = runs.subscribe(send);
    send(runs.snapshot());
    // Keeps proxies from closing a quiet connection.
    const ping = setInterval(() => void stream.write(': ping\n\n').catch(() => {}), 25_000);
    await new Promise<void>((resolve) => stream.onAbort(resolve));
    clearInterval(ping);
    unsubscribe();
  }));

  app.post('/:id/stop', (c) => {
    if (!runs.stop(Number(c.req.param('id')))) throw new NotFound('This run has already finished');
    return c.json({ ok: true });
  });

  return app;
}
