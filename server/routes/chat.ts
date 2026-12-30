import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { ChatEvent, RunClaude } from '../claude/agent.ts';
import { parseChoice } from '../claude/models.ts';
import { Conflict, Invalid, NotFound, type Store, type ToolUse } from '../db.ts';
import { commandRunner, createApprovals, type CommandCard, type Execute } from '../remote.ts';

export function chatRoutes(store: Store, runClaude: RunClaude, execute?: Execute) {
  const approvals = createApprovals();
  const app = new Hono();
  const busy = new Set<number>();

  app.get('/', async (c) => c.json(await store.listConversations()));
  app.post('/', async (c) => {
    const { title, server } = await c.req.json<any>();
    if (server && !execute) throw new Invalid('Server mode is not set up');
    return c.json(await store.createConversation(String(title ?? ''), Boolean(server)), 201);
  });
  app.post('/approvals/:id', async (c) => {
    const { approve } = await c.req.json<any>();
    if (!approvals.decide(c.req.param('id'), approve === true)) throw new NotFound('This command is no longer waiting');
    return c.json({ ok: true });
  });
  app.get('/:id', async (c) => {
    const id = Number(c.req.param('id'));
    await store.getConversation(id);
    return c.json(await store.listMessages(id));
  });
  app.delete('/:id', async (c) => {
    await store.deleteConversation(Number(c.req.param('id')));
    return c.json({ ok: true });
  });

  app.post('/:id/messages', async (c) => {
    const id = Number(c.req.param('id'));
    const { text, pageId, model, effort } = await c.req.json<any>();
    const prompt = String(text ?? '').trim();
    if (!prompt) throw new Invalid('Message is empty');
    const conversation = await store.getConversation(id);
    if (conversation.server && !execute) throw new Invalid('Server mode is no longer set up');
    const page = pageId ? await store.getPage(Number(pageId)) : null;
    // Nothing may be awaited between this check and busy.add.
    if (busy.has(id)) throw new Conflict('Claude is still replying in this chat');
    busy.add(id);
    try {
      await store.addMessage(id, 'user', prompt);
    } catch (error) {
      busy.delete(id);
      throw error;
    }

    const controller = new AbortController();
    return streamSSE(c, async (stream) => {
      stream.onAbort(() => controller.abort());
      let answer = '';
      const tools: ToolUse[] = [];
      const commands: CommandCard[] = [];
      const send = (event: ChatEvent) => stream.writeSSE({ data: JSON.stringify(event) });
      try {
        const context = page ? `[The user is viewing page ${page.id}: ${JSON.stringify(page.title)}]\n\n` : '';
        const run = conversation.server && execute
          ? commandRunner({ approvals, execute, signal: controller.signal, cards: commands, show: (command) => send({ type: 'command', command }) })
          : undefined;
        const turn = { prompt: context + prompt, sessionId: conversation.session_id, signal: controller, run, choice: parseChoice({ model, effort }) };
        for await (const event of runClaude(turn, (session) => store.setSession(id, session))) {
          if (event.type === 'text') answer += event.text;
          if (event.type === 'tool') tools.push(event.tool);
          if (event.type === 'error' || event.type === 'notice') answer += `${answer ? '\n\n' : ''}> ${event.text}`;
          await send(event);
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          console.error(error);
          const text = 'Claude could not reply. Check the server log.';
          answer += `${answer ? '\n\n' : ''}> ${text}`;
          await send({ type: 'error', text });
        }
      } finally {
        if (controller.signal.aborted) answer += `${answer ? '\n\n' : ''}> Stopped.`;
        try {
          if (answer || tools.length || commands.length) await store.addMessage(id, 'assistant', answer, tools, commands);
        } catch (error) {
          console.error('The reply could not be saved:', error);
        }
        busy.delete(id);
        await send({ type: 'done' });
      }
    });
  });

  return app;
}
