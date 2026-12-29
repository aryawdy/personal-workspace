import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../server/app.ts';
import { createAuth } from '../server/auth.ts';
import { claudeEnv, claudeOptions, claudeRunner, type RunClaude } from '../server/claude/agent.ts';
import { workspaceTools } from '../server/claude/tools.ts';
import type { Config } from '../server/config.ts';
import { Conflict, Invalid, openStore } from '../server/db.ts';
import { probe } from '../server/health.ts';

const config: Config = {
  password: 'test-password', port: 0, host: '127.0.0.1', dataDir: join(tmpdir(), 'workspace-test'),
  oauthToken: 'test-token', model: '', webAccess: true, cookieSecure: false,
};
const memory = () => openStore(':memory:');

test('editing a page keeps the old version and restore brings it back', () => {
  const store = memory();
  const page = store.createPage({ title: 'Design', section: 'game-design', content: 'v1' });
  store.updatePage(page.id, { content: 'v2' }, 'claude');
  const [revision] = store.listRevisions(page.id);
  assert.equal(revision?.content, 'v1');
  assert.equal(revision?.replaced_by, 'claude');
  assert.equal(store.restoreRevision(page.id, revision!.id).content, 'v1');
});

test('a stale save is rejected', () => {
  const store = memory();
  const page = store.createPage({ title: 'A', section: 'other' });
  store.updatePage(page.id, { content: 'from claude' }, 'claude');
  assert.throws(() => store.updatePage(page.id, { content: 'mine', version: page.version }, 'you'), Conflict);
});

test('deleting a parent keeps the child pages', () => {
  const store = memory();
  const parent = store.createPage({ title: 'Parent', section: 'projects' });
  const child = store.createPage({ title: 'Child', section: 'other', parent_id: parent.id });
  assert.equal(child.section, 'projects');
  store.deletePage(parent.id);
  assert.equal(store.getPage(child.id).parent_id, null);
});

test('search treats wildcards literally', () => {
  const store = memory();
  store.createPage({ title: 'Proxmox', section: 'homelab', content: '100% uptime' });
  assert.equal(store.searchPages('100%').length, 1);
  assert.equal(store.searchPages('%x%').length, 0);
});

test('cards move and reorder', () => {
  const store = memory();
  const [todo, doing] = store.createBoard('Game').columns;
  const a = store.addCard(todo!.id, 'a');
  store.addCard(doing!.id, 'b');
  store.updateCard(a.id, { column_id: doing!.id, position: 0 });
  const board = store.getBoard(todo!.board_id);
  assert.deepEqual(board.columns[0]?.cards, []);
  assert.deepEqual(board.columns[1]?.cards.map((c) => c.title), ['a', 'b']);
});

test('service URLs must be http or https', () => {
  assert.throws(() => memory().addService({ name: 'x', url: 'file:///etc/passwd' }), Invalid);
});

test('status check: below 500 is up, 500 and closed ports are down', async () => {
  const server = createServer((req, res) => res.writeHead(req.url === '/bad' ? 500 : 401).end());
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address() as { port: number };
  const base = `http://127.0.0.1:${address.port}`;
  assert.equal((await probe(base)).status, 'up');
  assert.equal((await probe(`${base}/bad`)).status, 'down');
  server.close();
  assert.equal((await probe(base)).status, 'down');
});

test('Claude never receives paid API credentials or the site password', () => {
  const env = claudeEnv(config, {
    Path: '/bin', ANTHROPIC_API_KEY: 'x', ANTHROPIC_AUTH_TOKEN: 'x', ANTHROPIC_BASE_URL: 'x',
    CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_USE_VERTEX: '1', WORKSPACE_PASSWORD: 'x',
  });
  assert.deepEqual(Object.keys(env).sort(), ['CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CONFIG_DIR', 'Path']);
});

test('Claude has no shell or file tools, and web access can be turned off', () => {
  const options = claudeOptions(config, memory());
  assert.deepEqual(options.tools, ['WebSearch', 'WebFetch']);
  assert.deepEqual(options.settingSources, []);
  assert.equal(options.strictMcpConfig, true);
  assert.deepEqual(claudeOptions({ ...config, webAccess: false }, memory()).tools, []);
});

test('no Claude tool can delete', () => {
  assert.equal(workspaceTools(memory()).some((t) => /delete|remove/.test(t.name)), false);
});

test('chat explains how to set up when there is no token', async () => {
  const run = claudeRunner({ ...config, oauthToken: '' }, memory());
  const events = [];
  for await (const e of run({ prompt: 'hi', sessionId: null, signal: new AbortController() }, () => {})) events.push(e);
  assert.equal(events[0]?.type, 'error');
});

test('login locks after five wrong passwords and tokens expire', () => {
  let time = 0;
  const auth = createAuth('test-password', 's', () => time);
  for (let i = 0; i < 5; i++) assert.equal(auth.login('nope', 'a'), 'wrong');
  assert.equal(auth.login('test-password', 'a'), 'locked');
  time = 16 * 60 * 1000;
  assert.equal(auth.login('test-password', 'a'), 'ok');
  const token = auth.issue();
  assert.equal(auth.verify(token), true);
  assert.equal(auth.verify(`${token}x`), false);
  assert.equal(createAuth('other-password', 's', () => time).verify(token), false);
  time += 31 * 24 * 3600 * 1000;
  assert.equal(auth.verify(token), false);
});

test('API needs a session, and chat stores the streamed reply', async () => {
  const store = memory();
  const runClaude: RunClaude = async function* (_turn, onSession) {
    onSession('session-1');
    yield { type: 'text', text: 'Hello' };
  };
  const app = createApp({ store, config, runClaude, auth: createAuth(config.password, 's') });
  const headers: Record<string, string> = { 'x-workspace': '1', 'content-type': 'application/json' };
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers, body: JSON.stringify(body) });

  assert.equal((await app.request('/api/pages')).status, 401);
  assert.equal((await app.request('/api/login', { method: 'POST', body: '{}' })).status, 403);
  const login = await post('/api/login', { password: config.password });
  headers.cookie = login.headers.get('set-cookie')!.split(';')[0]!;

  const chat = (await (await post('/api/chat', { title: 'hi' })).json()) as { id: number };
  const stream = await (await post(`/api/chat/${chat.id}/messages`, { text: 'hi' })).text();
  assert.match(stream, /"Hello"/);
  assert.match(stream, /"done"/);
  assert.deepEqual(store.listMessages(chat.id).map((m) => m.content), ['hi', 'Hello']);
  assert.equal(store.getConversation(chat.id).session_id, 'session-1');
});
