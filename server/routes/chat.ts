import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { ChatEvent, RunClaude } from '../claude/agent.ts';
import { Conflict, Invalid, type Store, type ToolUse } from '../db.ts';

export function chatRoutes(store: Store, runClaude: RunClaude) {
  const app = new Hono();
  const busy = new Set<number>();

  app.get('/', (c) => c.json(store.listConversations()));
  app.post('/', async (c) => c.json(store.createConversation(String((await c.req.json<any>()).title ?? '')), 201));
  app.get('/:id', (c) => {
    const id = Number(c.req.param('id'));
    store.getConversation(id);
    return c.json(store.listMessages(id));
  });
  app.delete('/:id', (c) => {
    store.deleteConversation(Number(c.req.param('id')));
    return c.json({ ok: true });
  });

  app.post('/:id/messages', async (c) => {
    const id = Number(c.req.param('id'));
    const { text, pageId } = await c.req.json<any>();
    const prompt = String(text ?? '').trim();
    if (!prompt) throw new Invalid('Message is empty');
    const conversation = store.getConversation(id);
    if (busy.has(id)) throw new Conflict('Claude is still replying in this chat');
    const page = pageId ? store.getPage(Number(pageId)) : null;
    busy.add(id);
    store.addMessage(id, 'user', prompt);

    const controller = new AbortController();
    return streamSSE(c, async (stream) => {
      stream.onAbort(() => controller.abort());
      let answer = '';
      const tools: ToolUse[] = [];
      const send = (event: ChatEvent) => stream.writeSSE({ data: JSON.stringify(event) });
      try {
        const context = page ? `[The user is viewing page ${page.id}: ${JSON.stringify(page.title)}]\n\n` : '';
        const turn = { prompt: context + prompt, sessionId: conversation.session_id, signal: controller };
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
        busy.delete(id);
        if (controller.signal.aborted) answer += `${answer ? '\n\n' : ''}> Stopped.`;
        if (answer || tools.length) store.addMessage(id, 'assistant', answer, tools);
        await send({ type: 'done' });
      }
    });
  });

  return app;
}
