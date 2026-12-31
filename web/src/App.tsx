import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Run } from '../../server/db.ts';
import { Agents } from './Agents.tsx';
import { api } from './api.ts';
import { Board } from './Board.tsx';
import { ChatPanel, type Selection } from './ChatPanel.tsx';
import { activity, duration, elapsed, followRuns, isActive, useFeed, useNow } from './feed.ts';
import { Figure } from './Figure.tsx';
import { PageEditor } from './PageEditor.tsx';
import { Services } from './Services.tsx';
import { Sidebar } from './Sidebar.tsx';

export function App() {
  const [signedIn, setSignedIn] = useState<boolean>();
  useEffect(() => {
    const out = () => setSignedIn(false);
    window.addEventListener('signed-out', out);
    api('GET', '/me').then(() => setSignedIn(true), out);
    return () => window.removeEventListener('signed-out', out);
  }, []);
  if (signedIn === undefined) return null;
  return signedIn ? <Workspace /> : <Login onDone={() => setSignedIn(true)} />;
}

function Login({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  function submit(event: FormEvent) {
    event.preventDefault();
    api('POST', '/login', { password }).then(onDone, (e: Error) => setError(e.message));
  }
  return (
    <main className="login">
      <form className="stack panel" onSubmit={submit}>
        <h1>Workspace</h1>
        <label>Password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary">Sign in</button>
      </form>
    </main>
  );
}

function Workspace() {
  const [route, setRoute] = useState(location.hash);
  const [refresh, setRefresh] = useState(0);
  const [panel, setPanel] = useState<'menu' | 'chat'>();
  const [chatOpen, setChatOpen] = useState(() => window.innerWidth > 1100);
  const dirty = useRef(false);
  const shown = useRef(location.hash);
  const [selection, setSelection] = useState<Selection>({ chat: null, view: 'chat' });
  const [focus, setFocus] = useState(0);

  useEffect(() => {
    const move = () => {
      if (location.hash === shown.current) return;
      if (dirty.current && !confirm('Leave without saving your changes?')) {
        history.replaceState(null, '', shown.current || location.pathname);
        return;
      }
      dirty.current = false;
      shown.current = location.hash;
      setRoute(location.hash);
      setPanel(undefined);
    };
    window.addEventListener('hashchange', move);
    return () => window.removeEventListener('hashchange', move);
  }, []);

  const changed = () => setRefresh((n) => n + 1);
  useEffect(() => followRuns(changed), []);
  const [, kind, rawId] = route.split('/');
  const id = Number(rawId);
  const pageId = kind === 'page' && id ? id : null;

  function openRun(run: Run) {
    setSelection({ chat: run.conversation_id, run: run.id, view: 'steps' });
    showChat();
  }
  function newAgent() {
    setSelection({ chat: null, view: 'chat' });
    showChat();
    setFocus((n) => n + 1);
  }
  function showChat() {
    if (window.innerWidth > 1100) setChatOpen(true);
    else setPanel('chat');
  }
  function toggleChat() {
    if (window.innerWidth > 1100) setChatOpen(!chatOpen);
    else setPanel(panel === 'chat' ? undefined : 'chat');
  }

  return (
    <div className={`app ${chatOpen ? 'with-chat' : ''}`} data-panel={panel}>
      <header>
        <button className="menu" onClick={() => setPanel(panel === 'menu' ? undefined : 'menu')}>Menu</button>
        <a href="#/" className="brand">Workspace</a>
        <Working onOpen={openRun} />
        <button onClick={toggleChat}>Chat</button>
        <button onClick={() => void api('POST', '/logout').then(() => window.dispatchEvent(new Event('signed-out')))}>Sign out</button>
      </header>
      <aside className="sidebar"><Sidebar refresh={refresh} current={route} pageId={pageId} onChanged={changed} /></aside>
      <main>
        {pageId ? <PageEditor key={pageId} id={pageId} refresh={refresh} onChanged={changed} onDirty={(d) => (dirty.current = d)} />
          : kind === 'board' && id ? <Board key={id} id={id} refresh={refresh} onChanged={changed} />
          : kind === 'services' ? <Services refresh={refresh} />
          : <Agents selected={selection.chat} onOpen={openRun} onNew={newAgent} />}
      </main>
      <aside className="assistant"><ChatPanel pageId={pageId} selection={selection} onSelect={setSelection} focus={focus} onClose={toggleChat} /></aside>
    </div>
  );
}

/** Who is working, on every page. */
function Working({ onOpen }: { onOpen: (run: Run) => void }) {
  const active = useFeed().runs.filter(isActive);
  const waiting = active.filter((run) => run.status === 'waiting').length;
  const now = useNow(active.length > 0);
  useEffect(() => {
    document.title = waiting ? `(${waiting}) Needs you - Workspace` : 'Workspace';
  }, [waiting]);
  return (
    <div className="working">
      <span className="sr" role="status">{waiting > 0 && `${waiting} waiting for your approval`}</span>
      {active.map((run) => (
        <button key={run.id} data-status={run.status} aria-label={`${run.prompt}. ${activity(run)}`} title={`${run.prompt}\n${activity(run)}`} onClick={() => onOpen(run)}>
          <Figure chat={run.conversation_id} headOnly />
          <span className="time">{run.status === 'waiting' ? 'Needs you' : duration(elapsed(run, now) ?? 0)}</span>
        </button>
      ))}
    </div>
  );
}
