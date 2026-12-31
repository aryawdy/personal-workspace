import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from '../server/app.ts';
import { createAuth } from '../server/auth.ts';
import { claudeEnv, claudeOptions, claudeRunner, type RunClaude } from '../server/claude/agent.ts';
import { workspaceTools } from '../server/claude/tools.ts';
import { loadConfig, type Config } from '../server/config.ts';
import { Conflict, Invalid, openStore } from '../server/db.ts';
import { checkServices, containerList, previewUrls, probe } from '../server/health.ts';
import { parseChoice } from '../server/claude/models.ts';
import { commandRunner, createApprovals, type CommandCard } from '../server/remote.ts';
import { createRuns, type RunEvent, type Runs } from '../server/runs.ts';
import { emptyDatabase, emptyStore } from './database.ts';

const config: Config = {
  password: 'test-password', port: 0, host: '127.0.0.1', dataDir: join(tmpdir(), 'workspace-test'),
  oauthToken: 'test-token', model: '', webAccess: true, cookieSecure: false, sshHost: 'server', sshUser: 'claude', sshPort: 22,
  databaseUrl: 'postgres://workspace:x@db/workspace',
};

test('editing a page keeps the old version and restore brings it back', async () => {
  const store = await emptyStore();
  const page = await store.createPage({ title: 'Design', section: 'game-design', content: 'v1' });
  await store.updatePage(page.id, { content: 'v2' }, 'claude');
  const [revision] = await store.listRevisions(page.id);
  assert.equal(revision?.content, 'v1');
  assert.equal(revision?.replaced_by, 'claude');
  assert.equal((await store.restoreRevision(page.id, revision!.id)).content, 'v1');
});

test('a stale save is rejected', async () => {
  const store = await emptyStore();
  const page = await store.createPage({ title: 'A', section: 'other' });
  await store.updatePage(page.id, { content: 'from claude' }, 'claude');
  await assert.rejects(store.updatePage(page.id, { content: 'mine', version: page.version }, 'you'), Conflict);
});

test('deleting a parent keeps the child pages', async () => {
  const store = await emptyStore();
  const parent = await store.createPage({ title: 'Parent', section: 'projects' });
  const child = await store.createPage({ title: 'Child', section: 'other', parent_id: parent.id });
  assert.equal(child.section, 'projects');
  await store.deletePage(parent.id);
  assert.equal((await store.getPage(child.id)).parent_id, null);
});

test('search treats wildcards literally', async () => {
  const store = await emptyStore();
  await store.createPage({ title: 'Proxmox', section: 'homelab', content: '100% uptime' });
  assert.equal((await store.searchPages('100%')).length, 1);
  assert.equal((await store.searchPages('%x%')).length, 0);
});

test('cards move and reorder', async () => {
  const store = await emptyStore();
  const [todo, doing] = (await store.createBoard('Game')).columns;
  const a = await store.addCard(todo!.id, 'a');
  await store.addCard(doing!.id, 'b');
  await store.updateCard(a.id, { column_id: doing!.id, position: 0 });
  const board = await store.getBoard(todo!.board_id);
  assert.deepEqual(board.columns[0]?.cards, []);
  assert.deepEqual(board.columns[1]?.cards.map((c) => c.title), ['a', 'b']);
});

test('service URLs must be http or https', async () => {
  await assert.rejects((await emptyStore()).addService({ name: 'x', url: 'file:///etc/passwd' }), Invalid);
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

test('Claude never receives paid API credentials or the site password', async () => {
  const env = claudeEnv(config, {
    Path: '/bin', ANTHROPIC_API_KEY: 'x', ANTHROPIC_AUTH_TOKEN: 'x', ANTHROPIC_BASE_URL: 'x',
    CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_USE_VERTEX: '1', WORKSPACE_PASSWORD: 'x', DATABASE_URL: 'x',
  });
  assert.deepEqual(Object.keys(env).sort(), ['CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CONFIG_DIR', 'Path']);
});

test('Claude has no shell or file tools, and web access can be turned off', async () => {
  const options = claudeOptions(config, await emptyStore());
  assert.deepEqual(options.tools, ['WebSearch', 'WebFetch']);
  assert.deepEqual(options.settingSources, []);
  assert.equal(options.strictMcpConfig, true);
  assert.deepEqual(claudeOptions({ ...config, webAccess: false }, await emptyStore()).tools, []);
});

test('no Claude tool can delete', async () => {
  assert.equal(workspaceTools(await emptyStore()).some((t) => /delete|remove/.test(t.name)), false);
});

test('chat explains how to set up when there is no token', async () => {
  const run = claudeRunner({ ...config, oauthToken: '' }, await emptyStore());
  const events = [];
  for await (const e of run({ prompt: 'hi', sessionId: null, signal: new AbortController() }, async () => {})) events.push(e);
  assert.equal(events[0]?.type, 'error');
});

test('login locks after five wrong passwords and tokens expire', async () => {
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
  const store = await emptyStore();
  const runClaude: RunClaude = async function* (_turn, onSession) {
    await onSession('session-1');
    yield { type: 'text', text: 'Hello' };
  };
  const app = createApp({ store, config, runClaude, auth: createAuth(config.password, 's') });
  const headers: Record<string, string> = { 'x-workspace': '1', 'content-type': 'application/json' };
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers, body: JSON.stringify(body) });

  assert.equal((await app.request('/api/pages')).status, 401);
  assert.equal((await app.request('/api/login', { method: 'POST', body: '{}' })).status, 403);
  const login = await post('/api/login', { password: config.password });
  headers.cookie = login.headers.get('set-cookie')!.split(';')[0]!;

  assert.equal((await app.request('/api/pages/abc', { headers })).status, 400);
  assert.equal((await app.request('/api/pages/999', { headers })).status, 404);

  const chat = (await (await post('/api/chat', { title: 'hi' })).json()) as { id: number };
  const events = await app.request('/api/runs/events', { headers });
  assert.equal((await post(`/api/chat/${chat.id}/messages`, { text: 'hi' })).status, 201);
  const stream = await readUntil(events, '"done"');
  assert.match(stream, /"snapshot"/);
  assert.match(stream, /"Hello"/);
  assert.deepEqual((await store.listMessages(chat.id)).map((m) => m.content), ['hi', 'Hello']);
  assert.equal((await store.getConversation(chat.id)).session_id, 'session-1');
});

/** Reads server-sent events until the text appears, then disconnects. */
async function readUntil(response: Response, text: string): Promise<string> {
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let seen = '';
  while (!seen.includes(text)) {
    const { value, done } = await reader.read();
    if (done) break;
    seen += value;
  }
  await reader.cancel();
  return seen;
}

/** Resolves with the first event that matches. */
const nextEvent = (runs: Runs, match: (event: RunEvent) => boolean) => new Promise<RunEvent>((resolve) => {
  const off = runs.subscribe((event) => {
    if (!match(event)) return;
    off();
    resolve(event);
  });
});
const statusIs = (status: string) => (event: RunEvent) => event.type === 'run' && event.run.status === status;

test('a run records its steps, their targets, tokens and model', async () => {
  const store = await emptyStore();
  const page = await store.createPage({ title: 'Proxmox', section: 'homelab' });
  const runs = createRuns(store, async function* () {
    yield { type: 'model', model: 'claude-opus-5-6' };
    yield { type: 'tool', id: 'a', tool: { name: 'read page', summary: String(page.id) }, input: { page_id: page.id } };
    yield { type: 'tool_end', id: 'a', failed: false };
    yield { type: 'tool', id: 'b', tool: { name: 'WebSearch', summary: 'x' }, input: { query: 'x' } };
    yield { type: 'tool_end', id: 'b', failed: true };
    yield { type: 'usage', input: 10, output: 5 };
  });
  const chat = await store.createConversation('x');
  const finished = nextEvent(runs, statusIs('done'));
  await runs.start(chat, 'go', null, {});
  await assert.rejects(runs.start(chat, 'again', null, {}), Conflict);
  await finished;
  await delay(20);
  const [run] = await store.listRuns();
  assert.deepEqual([run!.status, run!.model, run!.input_tokens, run!.output_tokens], ['done', 'claude-opus-5-6', 10, 5]);
  assert.deepEqual(run!.steps.map((s) => [s.kind, s.summary, s.failed]), [['pages', 'Proxmox', false], ['web', 'x', true]]);
  assert.ok(run!.ended_at && run!.steps.every((s) => s.ended_at));
  assert.deepEqual((await store.listMessages(chat.id)).map((m) => m.run_id), [run!.id, run!.id]);
});

test('a run waits for approval, and other runs go on meanwhile', async () => {
  const store = await emptyStore();
  const ran: string[] = [];
  const runs = createRuns(store, async function* ({ run }) {
    if (run) await run('uptime', 'Check load');
    yield { type: 'text', text: 'ok' };
  }, async (command) => (ran.push(command), { exit: 0, output: '' }));
  const waiting = nextEvent(runs, statusIs('waiting'));
  await runs.start(await store.createConversation('server', true), 'load?', null, {});
  await waiting;
  const other = nextEvent(runs, statusIs('done'));
  await runs.start(await store.createConversation('normal'), 'hi', null, {});
  await other;
  assert.deepEqual(ran, []);
  const snapshot = runs.snapshot();
  assert.ok(snapshot.type === 'snapshot' && snapshot.live.length === 1);
  const finished = nextEvent(runs, statusIs('done'));
  runs.decide(snapshot.live[0]!.commands[0]!.id, true);
  const event = await finished;
  assert.deepEqual(ran, ['uptime']);
  assert.ok(event.type === 'run');
  assert.deepEqual(event.run.steps.map((s) => s.kind), ['wait', 'homelab']);
});

test('stopping a run denies its command, and a restart closes runs that were cut off', async () => {
  const store = await emptyStore();
  const ran: string[] = [];
  const runs = createRuns(store, async function* ({ run }) {
    yield { type: 'text', text: await run!('reboot', '') };
  }, async (command) => (ran.push(command), { exit: 0, output: '' }));
  const waiting = nextEvent(runs, statusIs('waiting'));
  const chat = await store.createConversation('server', true);
  const { id } = await runs.start(chat, 'reboot', null, {});
  await waiting;
  const stopped = nextEvent(runs, statusIs('stopped'));
  assert.equal(runs.stop(id), true);
  await stopped;
  assert.deepEqual(ran, []);
  assert.equal(runs.stop(id), false);

  await store.createRun(chat, 'cut off', {});
  await store.interruptRuns();
  const [run] = await store.listRuns();
  assert.deepEqual([run!.status, run!.ended_at], ['stopped', null]);
});

test('a command runs only after approval', async () => {
  const approvals = createApprovals();
  const ran: string[] = [];
  const cards: CommandCard[] = [];
  const decisions = [false, true];
  const run = commandRunner({
    approvals, cards, signal: new AbortController().signal,
    execute: async (command) => (ran.push(command), { exit: 0, output: 'ok' }),
    show: async (card) => {
      if (card.status === 'waiting') approvals.decide(card.id, decisions.shift()!);
    },
  });
  assert.match(await run('rm -rf /srv/x', ''), /did not approve/);
  assert.deepEqual(ran, []);
  assert.match(await run('ls', ''), /ok/);
  assert.deepEqual(ran, ['ls']);
  assert.deepEqual(cards.map((c) => c.status), ['denied', 'done']);
  assert.match(await run('ls\rrm -rf /', ''), /hidden characters/);
  assert.equal(ran.length, 1);
});

test('stopping or waiting too long counts as denied', async () => {
  const stop = new AbortController();
  const waiting = createApprovals().wait('a', stop.signal);
  stop.abort();
  assert.equal(await waiting, false);
  assert.equal(await createApprovals(5).wait('b', new AbortController().signal), false);
});

test('server mode has no web access and no built-in tools', async () => {
  const options = claudeOptions(config, await emptyStore(), async () => '');
  assert.deepEqual(options.tools, []);
  assert.deepEqual(options.allowedTools, ['mcp__workspace__*']);
});

test('when two saves race, only one wins', async () => {
  const store = await emptyStore();
  const page = await store.createPage({ title: 'A', section: 'other' });
  const saves = await Promise.allSettled(['x', 'y', 'z'].map((content) => store.updatePage(page.id, { content, version: page.version }, 'you')));
  assert.equal(saves.filter((s) => s.status === 'fulfilled').length, 1);
  assert.equal((await store.getPage(page.id)).version, 2);
});

test('data survives a restart, and command output with NUL bytes can be stored', async () => {
  const database = await emptyDatabase();
  const store = await openStore(database);
  const chat = await store.createConversation('x', true);
  const card: CommandCard = { id: '1', command: 'cat', reason: '', status: 'done', exit: 0, output: 'a\0b' };
  await store.addMessage(chat.id, 'assistant', 'a\0b', [{ name: 'list pages', summary: '' }], [card]);
  const cookie = await store.setting('cookie_secret', () => 'first');

  const again = await openStore(database);
  assert.equal(await again.setting('cookie_secret', () => 'second'), cookie);
  assert.equal((await again.getConversation(chat.id)).server, true);
  const [message] = await again.listMessages(chat.id);
  assert.equal(message?.content, 'ab');
  assert.deepEqual(message?.commands, [card]);
  assert.match(message!.created_at, /^\d{4}-.*Z$/);
});

test('columns and cards are added at the end', async () => {
  const store = await emptyStore();
  const board = await store.createBoard('B');
  await store.addColumn(board.id, 'Later');
  const { columns } = await store.getBoard(board.id);
  assert.deepEqual(columns.map((c) => c.name), ['To do', 'Doing', 'Done', 'Later']);
  await store.addCard(columns[3]!.id, 'one');
  assert.equal((await store.addCard(columns[3]!.id, 'two')).position, 1);
});

test('DATABASE_URL is required, and a bad one is not repeated in the error', () => {
  const env = (DATABASE_URL?: string) => ({ WORKSPACE_PASSWORD: 'test-password', DATABASE_URL });
  const url = 'postgres://u:p@db:5432/workspace?sslmode=disable&connect_timeout=10';
  assert.equal(loadConfig(env(url)).databaseUrl, url);
  for (const bad of [undefined, '', 'mysql://u:hunter2@db/x', 'u:hunter2@db']) {
    assert.throws(() => loadConfig(env(bad)), (e: Error) => /DATABASE_URL/.test(e.message) && !e.message.includes('hunter2'));
  }
});

test('PORT can be set, defaults to 3000 and must be valid', () => {
  const load = (PORT?: string) => loadConfig({ WORKSPACE_PASSWORD: 'test-password', DATABASE_URL: 'postgres://u:p@db/x', PORT }).port;
  assert.equal(load(), 3000);
  assert.equal(load('8092'), 8092);
  assert.throws(() => load('abc'), /PORT/);
  assert.throws(() => load('70000'), /PORT/);
});

test('a service named like a container takes its status from Podman', async () => {
  const store = await emptyStore();
  await store.addService({ name: 'vaultwarden' });
  await store.addService({ name: 'Monitor' });
  await store.addService({ name: 'old', url: 'http://127.0.0.1:1' });
  await store.addService({ name: 'manual' });
  let command = '';
  const list = containerList(async (text) => {
    command = text;
    return { exit: 0, output: 'vaultwarden|running|Up 3 days (healthy)\nmonitor|running|Up 1 day (unhealthy)\nold|exited|Exited (0) 2 months ago\n' };
  });
  await checkServices(store, list);
  const status = Object.fromEntries((await store.listServices()).map((s) => [s.name, s.status]));
  assert.deepEqual(status, { vaultwarden: 'up', Monitor: 'warn', old: 'down', manual: 'unknown' });
  assert.match((await store.listServices()).find((s) => s.name === 'old')!.detail, /Exited.*ECONNREFUSED/);
  assert.match(command, /^sudo -n podman ps -a /);

  // Without Podman's answer the dots must not stay green.
  await checkServices(store, containerList(async () => ({ exit: 1, output: 'sudo: a password is required' })));
  assert.equal((await store.listServices()).find((s) => s.name === 'vaultwarden')!.status, 'unknown');
});

test('only known models and effort levels reach Claude', async () => {
  assert.deepEqual(parseChoice({ model: 'claude-opus-5-6', effort: 'max' }), { model: 'claude-opus-5-6', effort: 'max' });
  assert.deepEqual(parseChoice({ model: '--dangerous', effort: 9 }), { model: undefined, effort: undefined });
  const options = claudeOptions({ ...config, model: 'sonnet' }, await emptyStore(), undefined, { model: 'claude-haiku-5-5', effort: 'low' });
  assert.deepEqual([options.model, options.effort], ['claude-haiku-5-5', 'low']);
  assert.equal(claudeOptions({ ...config, model: 'sonnet' }, await emptyStore()).model, 'sonnet');
});

test('previews also try the workspace address, but only for containers on this server', () => {
  const lan = 'http://192.168.0.10:3000/x';
  assert.deepEqual(previewUrls({ url: lan, on_server: true }, '100.64.0.1'), [lan, 'http://100.64.0.1:3000/x']);
  assert.deepEqual(previewUrls({ url: lan, on_server: false }, '100.64.0.1'), [lan]);
  assert.deepEqual(previewUrls({ url: 'https://site.example/', on_server: true }, '100.64.0.1'), ['https://site.example/']);
  assert.deepEqual(previewUrls({ url: '', on_server: true }, '100.64.0.1'), []);
});

test('the check notices sites that forbid embedding', async () => {
  const { createServer } = await import('node:http');
  const server = createServer((req, res) => {
    if (req.url === '/blocked') res.setHeader('X-Frame-Options', 'DENY');
    res.end('ok');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  assert.equal((await probe(`${base}/blocked`)).blocksEmbedding, true);
  assert.equal((await probe(`${base}/open`)).blocksEmbedding, false);
  server.close();
});
