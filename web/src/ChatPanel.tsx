import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Conversation, Message, ToolUse } from '../../server/db.ts';
import type { CommandCard } from '../../server/remote.ts';
import { EFFORTS, MODELS } from '../../server/claude/models.ts';
import { api, streamChat } from './api.ts';
import { attempt, Markdown, useStored } from './ui.tsx';

type Shown = { role: 'user' | 'assistant'; content: string; tools: ToolUse[]; commands: CommandCard[] };
type ServerInfo = { target: string; publicKey: string } | null | undefined;

export function ChatPanel({ pageId, onChanged }: { pageId: number | null; onChanged: () => void }) {
  const [chats, setChats] = useState<Conversation[]>([]);
  const [chatId, setChatId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Shown[]>([]);
  const [input, setInput] = useState('');
  const [usePage, setUsePage] = useState(true);
  const [server, setServer] = useState<ServerInfo>();
  const [serverChat, setServerChat] = useState(false);
  const [model, setModel] = useStored('chat-model');
  const [effort, setEffort] = useStored('chat-effort');
  const [running, setRunning] = useState(false);
  const stop = useRef<AbortController>(null);
  const end = useRef<HTMLDivElement>(null);

  const loadChats = () => attempt(api<Conversation[]>('GET', '/chat').then(setChats));
  useEffect(() => {
    void loadChats();
    void attempt(api<{ server: ServerInfo }>('GET', '/me').then((me) => setServer(me.server)));
  }, []);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [messages]);

  async function open(id: number | null) {
    setChatId(id);
    setMessages([]);
    setServerChat(Boolean(chats.find((c) => c.id === id)?.server));
    if (id) await attempt(api<Message[]>('GET', `/chat/${id}`).then(setMessages));
  }

  async function remove() {
    if (!chatId || !confirm('Delete this chat?')) return;
    await attempt(api('DELETE', `/chat/${chatId}`));
    await open(null);
    await loadChats();
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    const text = input.trim();
    if (!text || running) return;
    setRunning(true);
    setInput('');
    const controller = new AbortController();
    stop.current = controller;
    const reply: Shown = { role: 'assistant', content: '', tools: [], commands: [] };
    try {
      const id = chatId ?? (await api<Conversation>('POST', '/chat', { title: text, server: serverChat })).id;
      setChatId(id);
      setMessages((list) => [...list, { role: 'user', content: text, tools: [], commands: [] }, reply]);
      const show = () => setMessages((list) => [...list.slice(0, -1), { ...reply, tools: [...reply.tools], commands: [...reply.commands] }]);
      await streamChat(`/chat/${id}/messages`, { text, pageId: usePage ? pageId : null, model, effort }, controller.signal, (e) => {
        if (e.type === 'text') reply.content += e.text;
        if (e.type === 'tool') reply.tools.push(e.tool);
        if (e.type === 'command') {
          const at = reply.commands.findIndex((c) => c.id === e.command.id);
          if (at < 0) reply.commands.push(e.command);
          else reply.commands[at] = e.command;
        }
        if (e.type === 'error' || e.type === 'notice') reply.content += `${reply.content ? '\n\n' : ''}> ${e.text}`;
        if (e.type === 'tool' || e.type === 'done') onChanged();
        show();
      });
    } catch (e) {
      if (!controller.signal.aborted) {
        setInput(text);
        alert((e as Error).message);
      }
    } finally {
      setRunning(false);
      onChanged();
      void loadChats();
    }
  }

  return (
    <div className="chat">
      <div className="row">
        <select aria-label="Chat" value={chatId ?? ''} disabled={running} onChange={(e) => void open(Number(e.target.value) || null)}>
          <option value="">New chat</option>
          {chats.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select>
        {chatId && !running && <button className="danger" onClick={remove}>Delete</button>}
      </div>
      {chatId === null && server !== undefined && (
        <label className="row">
          <input type="checkbox" checked={serverChat} disabled={!server} onChange={(e) => setServerChat(e.target.checked)} />
          Server mode{!server && ' (not set up)'}
        </label>
      )}
      {chatId === null && server === null && <ServerSetup />}
      {server && serverChat && <ServerKey {...server} />}
      <div className="messages" aria-live="polite">
        {messages.map((m, i) => (
          <article key={i} className={m.role}>
            {m.tools.length > 0 && (
              <ul className="tools">{m.tools.map((t, n) => <li key={n}>{t.name}{t.summary && `: ${t.summary}`}</li>)}</ul>
            )}
            {m.role === 'user' ? <p>{m.content}</p> : <Markdown text={m.content} />}
            {m.commands.map((c) => <Command key={c.id} card={c} live={running && i === messages.length - 1} />)}
            {running && i === messages.length - 1 && !m.content && m.commands.length === 0 && <p className="muted">Working…</p>}
          </article>
        ))}
        <div ref={end} />
      </div>
      <form className="stack" onSubmit={submit}>
        {pageId && (
          <label className="row">
            <input type="checkbox" checked={usePage} onChange={(e) => setUsePage(e.target.checked)} />
            Include this page
          </label>
        )}
        <div className="row">
          <select aria-label="Model" value={model} onChange={(e) => setModel(e.target.value)}>
            <option value="">Default model</option>
            {MODELS.map((m) => <option key={m} value={m}>{m[0]!.toUpperCase() + m.slice(1)}</option>)}
          </select>
          <select aria-label="Effort" value={effort} onChange={(e) => setEffort(e.target.value)}>
            <option value="">Default effort</option>
            {EFFORTS.map((level) => <option key={level} value={level}>Effort: {level}</option>)}
          </select>
        </div>
        <textarea aria-label="Message Claude" placeholder="Message Claude" rows={3} value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit();
            }
          }} />
        {running
          ? <button type="button" onClick={() => stop.current?.abort()}>Stop</button>
          : <button className="primary">Send</button>}
      </form>
    </div>
  );
}

const STATES = { waiting: 'Waiting for you', running: 'Running…', done: 'Done', denied: 'Not run' };

function Command({ card, live }: { card: CommandCard; live: boolean }) {
  const [sent, setSent] = useState(false);
  function decide(approve: boolean) {
    setSent(true);
    void attempt(api('POST', `/chat/approvals/${card.id}`, { approve }));
  }
  return (
    <div className="command panel stack">
      {card.reason && <p>{card.reason}</p>}
      <pre>{card.command}</pre>
      {card.status === 'waiting' && live ? (
        <div className="row">
          <button type="button" className="primary" disabled={sent} onClick={() => decide(true)}>Approve</button>
          <button type="button" disabled={sent} onClick={() => decide(false)}>Deny</button>
        </div>
      ) : (
        <p className="muted">{STATES[card.status]}{card.exit !== null && `, exit ${card.exit}`}</p>
      )}
      {card.output && <details><summary>Output</summary><pre className="output">{card.output}</pre></details>}
    </div>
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
