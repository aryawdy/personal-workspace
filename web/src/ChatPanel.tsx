import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Conversation, Message, Run } from '../../server/db.ts';
import { EFFORTS, MODELS } from '../../server/claude/models.ts';
import { Steps } from './Agents.tsx';
import { api } from './api.ts';
import { Command } from './Command.tsx';
import { activity, addRun, duration, elapsed, isActive, reloadRuns, useFeed, useNow, useRunText } from './feed.ts';
import { attempt, Markdown, useStored } from './ui.tsx';

type ServerInfo = { target: string; publicKey: string } | null | undefined;
export type Selection = { chat: number | null; run?: number; view: 'chat' | 'steps' };
type Props = { pageId: number | null; selection: Selection; onSelect: (selection: Selection) => void; focus: number; onClose: () => void };

export function ChatPanel({ pageId, selection, onSelect, focus, onClose }: Props) {
  const { runs, commands } = useFeed();
  const [chats, setChats] = useState<Conversation[]>([]);
  const [loaded, setLoaded] = useState<{ chat: number; messages: Message[] }>();
  const [input, setInput] = useState('');
  const [usePage, setUsePage] = useState(true);
  const [server, setServer] = useState<ServerInfo>();
  const [serverChat, setServerChat] = useState(false);
  const [model, setModel] = useStored('chat-model-id');
  const [effort, setEffort] = useStored('chat-effort');
  const [sending, setSending] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  const chatId = selection.chat;
  const latest = runs.find((run) => run.conversation_id === chatId);
  const active = latest && isActive(latest) ? latest : undefined;
  const run = runs.find((r) => r.id === selection.run) ?? latest;
  const messages = loaded?.chat === chatId ? loaded.messages : [];
  // Shown until the stored reply has been loaded, so the text never flickers away.
  const streaming = latest && (active || (loaded?.chat === chatId && !messages.some((m) => m.run_id === latest.id && m.role === 'assistant'))) ? latest : undefined;
  const steps = selection.view === 'steps' && run;

  const newestRun = runs[0]?.id;
  useEffect(() => {
    void attempt(api<Conversation[]>('GET', '/chat').then(setChats));
  }, [newestRun]);
  useEffect(() => {
    void attempt(api<{ server: ServerInfo }>('GET', '/me').then((me) => setServer(me.server)));
  }, []);
  useEffect(() => {
    if (!chatId) return;
    let current = true;
    void attempt(api<Message[]>('GET', `/chat/${chatId}`).then((list) => current && setLoaded({ chat: chatId, messages: list })));
    return () => { current = false; };
  }, [chatId, latest?.id, Boolean(active)]);
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [loaded, steps]);
  useEffect(() => {
    if (focus) box.current?.focus();
  }, [focus]);

  function follow() {
    const el = scroller.current;
    // Leaves you alone when you have scrolled up to read.
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 160) el.scrollTo({ top: el.scrollHeight });
  }

  async function remove() {
    if (!chatId || !confirm('Delete this chat and its runs?')) return;
    await attempt(api('DELETE', `/chat/${chatId}`).then(async () => {
      onSelect({ chat: null, view: 'chat' });
      setChats((list) => list.filter((c) => c.id !== chatId));
      await reloadRuns();
    }));
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    const text = input.trim();
    if (!text || sending || active) return;
    setSending(true);
    try {
      const id = chatId ?? (await api<Conversation>('POST', '/chat', { title: text, server: serverChat })).id;
      const started = await api<Run>('POST', `/chat/${id}/messages`, { text, pageId: usePage ? pageId : null, model, effort });
      addRun(started);
      setInput('');
      onSelect({ chat: id, view: 'chat' });
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  const onServer = chatId === null ? serverChat : chats.find((c) => c.id === chatId)?.server;

  return (
    <div className="chat">
      <div className="row">
        <select aria-label="Chat" value={chatId ?? ''} onChange={(e) => onSelect({ chat: Number(e.target.value) || null, view: 'chat' })}>
          <option value="">New agent</option>
          {chats.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select>
        {chatId && !active && <button className="danger" onClick={remove}>Delete</button>}
        <button className="close" onClick={onClose}>Close</button>
      </div>
      {run && (
        <div className="segmented" role="group" aria-label="Show">
          <button aria-pressed={!steps} onClick={() => onSelect({ chat: chatId, view: 'chat' })}>Chat</button>
          <button aria-pressed={Boolean(steps)} onClick={() => onSelect({ chat: chatId, run: run.id, view: 'steps' })}>Steps</button>
        </div>
      )}
      {chatId === null && server !== undefined && (
        <label className="row">
          <input type="checkbox" checked={serverChat} disabled={!server} onChange={(e) => setServerChat(e.target.checked)} />
          Server mode{!server && ' (not set up)'}
        </label>
      )}
      {chatId === null && server === null && <ServerSetup />}
      {server && onServer && <ServerKey {...server} />}
      <div className="messages" ref={scroller}>
        {steps ? (
          <>
            <Steps run={steps} />
            {(commands[steps.id] ?? []).filter((c) => c.status === 'waiting').map((c) => <Command key={c.id} card={c} live />)}
          </>
        ) : chatId !== null && (
          <>
            {messages.map((m) => <Reply key={m.id} message={m} run={runs.find((r) => r.id === m.run_id)} onSteps={(id) => onSelect({ chat: chatId, run: id, view: 'steps' })} />)}
            {streaming && <LiveReply key={streaming.id} run={streaming} commands={commands[streaming.id] ?? []} onGrow={follow} />}
          </>
        )}
      </div>
      <form className="composer" onSubmit={submit}>
        {pageId && (
          <label className="row">
            <input type="checkbox" checked={usePage} onChange={(e) => setUsePage(e.target.checked)} />
            Include this page
          </label>
        )}
        <textarea ref={box} aria-label="Message Claude" placeholder={chatId ? 'Reply' : 'What should this agent do?'} rows={3} value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit();
            }
          }} />
        <div className="row">
          <select aria-label="Model" value={model} onChange={(e) => setModel(e.target.value)}>
            <option value="">Default model</option>
            {MODELS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          <select aria-label="Effort" value={effort} onChange={(e) => setEffort(e.target.value)}>
            <option value="">Default effort</option>
            {EFFORTS.map((level) => <option key={level} value={level}>Effort: {level}</option>)}
          </select>
          {active
            ? <button type="button" onClick={() => void attempt(api('POST', `/runs/${active.id}/stop`))}>Stop</button>
            : <button className="primary" disabled={sending}>Send</button>}
        </div>
      </form>
    </div>
  );
}

function Reply({ message: m, run, onSteps }: { message: Message; run?: Run; onSteps: (run: number) => void }) {
  if (m.role === 'user') return <article className="user"><p>{m.content}</p></article>;
  const time = run && elapsed(run, 0);
  return (
    <article>
      {m.commands.map((c) => <Command key={c.id} card={c} live={false} />)}
      <Markdown text={m.content} />
      {run
        ? <button className="steps-link" onClick={() => onSteps(run.id)}>{run.steps.length} {run.steps.length === 1 ? 'step' : 'steps'}{time !== null && time !== undefined && ` in ${duration(time)}`}</button>
        : m.tools.length > 0 && <ul className="tools">{m.tools.map((t, n) => <li key={n}>{t.name}{t.summary && `: ${t.summary}`}</li>)}</ul>}
    </article>
  );
}

function LiveReply({ run, commands, onGrow }: { run: Run; commands: Parameters<typeof Command>[0]['card'][]; onGrow: () => void }) {
  const text = useRunText(run.id);
  const now = useNow(isActive(run));
  useEffect(onGrow, [text, commands.length, run.steps.length]);
  return (
    <article>
      {commands.map((c) => <Command key={c.id} card={c} live />)}
      {text && <Markdown text={text} />}
      {isActive(run) && <p className="now" data-kind={run.steps.findLast((s) => !s.ended_at)?.kind}>{activity(run)}<span className="time">{duration(elapsed(run, now) ?? 0)}</span></p>}
    </article>
  );
}

function ServerSetup() {
  return (
    <details className="server-mode">
      <summary>Let Claude run commands on your server</summary>
      <p>In your Portainer stack, set these environment variables and redeploy:</p>
      <pre>{'SSH_HOST=host.containers.internal\nSSH_USER=claude'}</pre>
      <p>The user must exist on the server. Every command waits for your approval.</p>
    </details>
  );
}

function ServerKey({ target, publicKey }: { target: string; publicKey: string }) {
  const user = target.split('@')[0];
  return (
    <details className="server-mode">
      <summary>Commands run on {target}</summary>
      <p>Once only, run this on the server to let the website in:</p>
      <pre>{`sudo -u ${user} mkdir -p -m 700 ~${user}/.ssh
echo '${publicKey}' | sudo -u ${user} tee -a ~${user}/.ssh/authorized_keys
sudo chmod 600 ~${user}/.ssh/authorized_keys`}</pre>
    </details>
  );
}
