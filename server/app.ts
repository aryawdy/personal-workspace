import { Hono, type Context } from 'hono';
import { getCookie, deleteCookie, setCookie } from 'hono/cookie';
import { bodyLimit } from 'hono/body-limit';
import { secureHeaders } from 'hono/secure-headers';
import { COOKIE, SESSION_SECONDS, type Auth } from './auth.ts';
import type { RunClaude } from './claude/agent.ts';
import type { Config } from './config.ts';
import type { ListContainers } from './health.ts';
import type { Execute } from './remote.ts';
import { Conflict, Invalid, NotFound, type Store } from './db.ts';
import { chatRoutes } from './routes/chat.ts';
import { boardRoutes } from './routes/boards.ts';
import { pageRoutes } from './routes/pages.ts';
import { runRoutes } from './routes/runs.ts';
import { serviceRoutes } from './routes/services.ts';
import { createRuns } from './runs.ts';

export type Deps = { store: Store; auth: Auth; config: Config; runClaude: RunClaude; serverMode?: { execute: Execute; target: string; publicKey: string }; containers?: ListContainers };

export function createApp({ store, auth, config, runClaude, serverMode, containers }: Deps) {
  const app = new Hono();
  const runs = createRuns(store, runClaude, serverMode?.execute);

  app.use(secureHeaders({
    // Remote images are blocked so injected Markdown cannot send workspace content to another server.
    contentSecurityPolicy: {
      defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:'], styleSrc: ["'self'", "'unsafe-inline'"],
      objectSrc: ["'none'"],
      // Service previews embed the service's own page.
      frameSrc: ['http:', 'https:'],
      // Lets the page test whether this browser can open a service before showing it.
      connectSrc: ["'self'", 'http:', 'https:'], baseUri: ["'none'"], frameAncestors: ["'none'"], formAction: ["'self'"],
    },
    strictTransportSecurity: false,
  }));
  app.use('/api/*', bodyLimit({ maxSize: 1024 * 1024 }));

  app.onError((error, c) => {
    if (error instanceof NotFound) return c.json({ error: error.message }, 404);
    if (error instanceof Conflict) return c.json({ error: error.message }, 409);
    if (error instanceof Invalid || error instanceof SyntaxError) return c.json({ error: error.message }, 400);
    // PostgreSQL's codes for an id that is not a valid number.
    if (['22P02', '22003'].includes((error as { code?: string }).code ?? '')) return c.json({ error: 'Invalid value' }, 400);
    console.error(error);
    return c.json({ error: 'Something went wrong' }, 500);
  });

  // Cross-site pages cannot send this header without a CORS preflight, which is never granted.
  app.use('/api/*', async (c, next) => {
    if (c.req.method !== 'GET' && c.req.header('x-workspace') !== '1') return c.json({ error: 'Forbidden' }, 403);
    await next();
  });

  app.post('/api/login', async (c) => {
    const { password } = await c.req.json<any>();
    const outcome = auth.login(String(password ?? ''), clientAddress(c));
    if (outcome === 'locked') return c.json({ error: 'Too many attempts. Wait 15 minutes.' }, 429);
    if (outcome === 'wrong') return c.json({ error: 'Wrong password' }, 401);
    setCookie(c, COOKIE, auth.issue(), { httpOnly: true, sameSite: 'Strict', secure: config.cookieSecure, path: '/', maxAge: SESSION_SECONDS });
    return c.json({ ok: true });
  });

  app.use('/api/*', async (c, next) => {
    if (!auth.verify(getCookie(c, COOKIE))) return c.json({ error: 'Sign in first' }, 401);
    await next();
  });

  app.post('/api/logout', (c) => {
    deleteCookie(c, COOKIE, { path: '/' });
    return c.json({ ok: true });
  });
  app.get('/api/me', (c) => c.json({
    chatReady: Boolean(config.oauthToken),
    server: serverMode ? { target: serverMode.target, publicKey: serverMode.publicKey } : null,
  }));

  app.route('/api/pages', pageRoutes(store));
  app.route('/api/boards', boardRoutes(store));
  app.route('/api/services', serviceRoutes(store, containers));
  app.route('/api/chat', chatRoutes(store, runs, Boolean(serverMode)));
  app.route('/api/runs', runRoutes(store, runs));
  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

  return app;
}

function clientAddress(c: Context): string {
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return env?.incoming?.socket?.remoteAddress ?? 'local';
}
