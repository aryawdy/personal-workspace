import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from './app.ts';
import { createAuth } from './auth.ts';
import { claudeRunner } from './claude/agent.ts';
import { loadConfig } from './config.ts';
import { openStore } from './db.ts';
import { checkServices } from './health.ts';

const config = loadConfig();
const store = openStore(join(config.dataDir, 'workspace.db'));
const auth = createAuth(config.password, store.setting('cookie_secret', () => randomBytes(32).toString('hex')));
const app = createApp({ store, auth, config, runClaude: claudeRunner(config, store) });

if (existsSync('dist/index.html')) {
  app.use('*', serveStatic({ root: './dist' }));
  app.get('*', (c) => c.html(readFileSync('dist/index.html', 'utf8')));
}

let checking = false;
async function check() {
  if (checking) return;
  checking = true;
  try {
    await checkServices(store);
  } finally {
    checking = false;
  }
}
void check();
setInterval(check, 60_000);

serve({ fetch: app.fetch, port: config.port, hostname: config.host }, () => {
  console.log(`Workspace on http://${config.host}:${config.port}`);
  if (!config.oauthToken) console.log('Chat is off until CLAUDE_CODE_OAUTH_TOKEN is set.');
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    store.close();
    process.exit(0);
  });
}
