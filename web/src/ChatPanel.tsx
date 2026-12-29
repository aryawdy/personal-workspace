import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Conversation, Message, ToolUse } from '../../server/db.ts';
import { api, streamChat } from './api.ts';
import { attempt, Markdown } from './ui.tsx';

type Shown = { role: 'user' | 'assistant'; content: string; tools: ToolUse[] };

export function ChatPanel({ pageId, onChanged }: { pageId: number | null; onChanged: () => void }) {
  const [chats, setChats] = useState<Conversation[]>([]);
  const [chatId, setChatId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Shown[]>([]);
  const [input, setInput] = useState('');
  const [usePage, setUsePage] = useState(true);
  const [running, setRunning] = useState(false);
  const stop = useRef<AbortController>(null);
  const end = useRef<HTMLDivElement>(null);

  const loadChats = () => attempt(api<Conversation[]>('GET', '/chat').then(setChats));
  useEffect(() => {
    void loadChats();
  }, []);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [messages]);

  async function open(id: number | null) {
    setChatId(id);
    setMessages([]);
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
    const reply: Shown = { role: 'assistant', content: '', tools: [] };
    try {
      const id = chatId ?? (await api<Conversation>('POST', '/chat', { title: text })).id;
      setChatId(id);
      setMessages((list) => [...list, { role: 'user', content: text, tools: [] }, reply]);
      const show = () => setMessages((list) => [...list.slice(0, -1), { ...reply, tools: [...reply.tools] }]);
      await streamChat(`/chat/${id}/messages`, { text, pageId: usePage ? pageId : null }, controller.signal, (e) => {
        if (e.type === 'text') reply.content += e.text;
        if (e.type === 'tool') reply.tools.push(e.tool);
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
      <div className="messages" aria-live="polite">
        {messages.map((m, i) => (
          <article key={i} className={m.role}>
            {m.tools.length > 0 && (
              <ul className="tools">{m.tools.map((t, n) => <li key={n}>{t.name}{t.summary && `: ${t.summary}`}</li>)}</ul>
            )}
            {m.role === 'user' ? <p>{m.content}</p> : <Markdown text={m.content} />}
            {running && i === messages.length - 1 && !m.content && <p className="muted">Working…</p>}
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
