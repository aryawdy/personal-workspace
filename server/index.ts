import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from './app.ts';
import { createAuth } from './auth.ts';
import { claudeRunner } from './claude/agent.ts';
import { loadConfig } from './config.ts';
import { openStore, type Store } from './db.ts';
import { checkServices, containerList } from './health.ts';
import { connect } from './postgres.ts';
import { ensureKey, sshExecute } from './remote.ts';

const config = loadConfig();
const database = connect({ connectionString: config.databaseUrl });

// After a reboot the database may start later than this container.
async function waitForStore(): Promise<Store> {
  for (;;) {
    try {
      return await openStore(database);
    } catch (error) {
      const { message, code } = error as Error & { code?: string };
      console.error(`PostgreSQL at ${new URL(config.databaseUrl).host} is not ready: ${message || code}. Trying again in 5 seconds.`);
      await sleep(5000);
    }
  }
}
const store = await waitForStore();
await store.interruptRuns();
const auth = createAuth(config.password, await store.setting('cookie_secret', () => randomBytes(32).toString('hex')));
const serverMode = config.sshHost && config.sshUser
  ? { execute: sshExecute(config), target: `${config.sshUser}@${config.sshHost}`, publicKey: ensureKey(config) }
  : undefined;
const containers = serverMode && containerList(serverMode.execute);
const app = createApp({ store, auth, config, runClaude: claudeRunner(config, store), serverMode, containers });

if (existsSync('dist/index.html')) {
  app.use('*', serveStatic({ root: './dist' }));
  app.get('*', (c) => c.html(readFileSync('dist/index.html', 'utf8')));
}

let checking = false;
async function check() {
  if (checking) return;
  checking = true;
  try {
    await checkServices(store, containers);
  } catch (error) {
    console.error(`Status check failed: ${(error as Error).message}`);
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
    void store.close().finally(() => process.exit(0));
  });
}
