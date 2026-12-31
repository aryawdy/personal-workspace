import type { ChatEvent, RunClaude } from './claude/agent.ts';
import type { Choice } from './claude/models.ts';
import { Conflict, type Conversation, type Page, type Run, type Step, type StepKind, type Store, type ToolUse } from './db.ts';
import { commandRunner, createApprovals, type CommandCard, type Execute } from './remote.ts';

export type LiveRun = { run: Run; text: string; commands: CommandCard[] };
export type RunEvent =
  | { type: 'snapshot'; now: string; live: LiveRun[] }
  | { type: 'run'; run: Run }
  | { type: 'text'; run_id: number; text: string }
  | { type: 'command'; run_id: number; command: CommandCard };

const now = () => new Date().toISOString();

export function stepKind(tool: string): StepKind {
  if (tool === 'WebSearch' || tool === 'WebFetch') return 'web';
  if (/page/.test(tool)) return 'pages';
  if (/board|card/.test(tool)) return 'boards';
  if (/service/.test(tool)) return 'homelab';
  return 'other';
}

/** Runs belong to the server, not to the browser tab that started them, so several can work at once. */
export function createRuns(store: Store, runClaude: RunClaude, execute?: Execute) {
  const approvals = createApprovals();
  const live = new Map<number, LiveRun & { controller: AbortController }>();
  const busy = new Set<number>();
  const listeners = new Set<(event: RunEvent) => void>();
  const publish = (event: RunEvent) => listeners.forEach((listener) => listener(event));

  async function save(run: Run) {
    publish({ type: 'run', run: structuredClone(run) });
    // Losing a progress update is not a reason to lose the run.
    await store.saveRun(run).catch((error) => console.error('Run progress could not be saved:', error));
  }

  /** Shows the page or board title where the tool was only given an id. */
  async function named(tool: ToolUse, input: Record<string, unknown>): Promise<ToolUse> {
    try {
      if (input.page_id && !input.title) return { ...tool, summary: (await store.getPage(Number(input.page_id))).title };
      if (input.board_id) return { ...tool, summary: (await store.getBoard(Number(input.board_id))).name };
    } catch {
      // Claude asked for something that does not exist; its id is all there is to show.
    }
    return tool;
  }

  async function start(conversation: Conversation, prompt: string, page: Page | null, choice: Choice): Promise<Run> {
    // Nothing may be awaited between this check and busy.add.
    if (busy.has(conversation.id)) throw new Conflict('Claude is still replying in this chat');
    busy.add(conversation.id);
    try {
      const run = await store.createRun(conversation, prompt, choice);
      await store.addMessage(conversation.id, 'user', prompt, [], [], run.id);
      const entry = { run, text: '', commands: [], controller: new AbortController() };
      live.set(run.id, entry);
      publish({ type: 'run', run: structuredClone(run) });
      void work(entry, conversation, page, prompt, choice);
      return structuredClone(run);
    } catch (error) {
      busy.delete(conversation.id);
      throw error;
    }
  }

  async function work(entry: LiveRun & { controller: AbortController }, conversation: Conversation, page: Page | null, prompt: string, choice: Choice) {
    const { run, commands, controller } = entry;
    const tools: ToolUse[] = [];
    const write = (text: string) => {
      entry.text += text;
      publish({ type: 'text', run_id: run.id, text });
    };
    const quote = (text: string) => write(`${entry.text ? '\n\n' : ''}> ${text}`);
    const begin = (id: string, kind: StepKind, name: string, summary: string) => {
      run.steps.push({ id, kind, name, summary, started_at: now(), ended_at: null, failed: false });
    };
    const end = (step: Step | undefined, failed = false) => {
      if (step && !step.ended_at) Object.assign(step, { ended_at: now(), failed });
    };
    const find = (id: string) => run.steps.find((step) => step.id === id);

    async function command(card: CommandCard) {
      const waiting = `${card.id}:wait`;
      if (card.status === 'waiting') begin(waiting, 'wait', 'wait for approval', card.reason);
      if (card.status === 'denied') end(find(waiting), true);
      if (card.status === 'running') {
        end(find(waiting));
        begin(card.id, 'homelab', 'run command', card.command);
      }
      if (card.status === 'done') end(find(card.id), card.exit !== 0);
      run.status = commands.some((c) => c.status === 'waiting') ? 'waiting' : 'running';
      publish({ type: 'command', run_id: run.id, command: card });
      await save(run);
    }

    async function handle(event: ChatEvent) {
      if (event.type === 'text') write(event.text);
      if (event.type === 'notice') quote(event.text);
      if (event.type === 'error') {
        run.error = event.text;
        quote(event.text);
      }
      if (event.type === 'model') run.model = event.model;
      if (event.type === 'usage') Object.assign(run, { input_tokens: event.input, output_tokens: event.output });
      if (event.type === 'tool') {
        const tool = await named(event.tool, event.input);
        tools.push(tool);
        begin(event.id, stepKind(event.tool.name), tool.name, tool.summary);
        await save(run);
      }
      if (event.type === 'tool_end' && find(event.id)) {
        end(find(event.id), event.failed);
        await save(run);
      }
    }

    try {
      const context = page ? `[The user is viewing page ${page.id}: ${JSON.stringify(page.title)}]\n\n` : '';
      const runCommand = conversation.server && execute
        ? commandRunner({ approvals, execute, signal: controller.signal, cards: commands, show: command })
        : undefined;
      const turn = { prompt: context + prompt, sessionId: conversation.session_id, signal: controller, run: runCommand, choice };
      for await (const event of runClaude(turn, (session) => store.setSession(conversation.id, session))) await handle(event);
    } catch (error) {
      if (!controller.signal.aborted) {
        console.error(error);
        run.error = 'Claude could not reply. Check the server log.';
        quote(run.error);
      }
    }
    if (controller.signal.aborted) quote('Stopped.');
    for (const step of run.steps) end(step, true);
    run.status = controller.signal.aborted ? 'stopped' : run.error ? 'failed' : 'done';
    run.ended_at = now();
    try {
      // The reply is stored before the run is announced as finished, so the browser finds it.
      if (entry.text || tools.length || commands.length) await store.addMessage(conversation.id, 'assistant', entry.text, tools, commands, run.id);
    } catch (error) {
      console.error('The reply could not be saved:', error);
    }
    live.delete(run.id);
    busy.delete(conversation.id);
    await save(run);
  }

  return {
    start,
    decide: approvals.decide,
    isBusy: (conversationId: number) => busy.has(conversationId),
    stop(id: number): boolean {
      const entry = live.get(id);
      entry?.controller.abort();
      return Boolean(entry);
    },
    snapshot: (): RunEvent => ({
      type: 'snapshot',
      now: now(),
      live: structuredClone([...live.values()].map(({ run, text, commands }) => ({ run, text, commands }))),
    }),
    subscribe(listener: (event: RunEvent) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
export type Runs = ReturnType<typeof createRuns>;
