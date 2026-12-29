import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from './api.ts';
import { Board } from './Board.tsx';
import { ChatPanel } from './ChatPanel.tsx';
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
  const [, kind, rawId] = route.split('/');
  const id = Number(rawId);
  const pageId = kind === 'page' && id ? id : null;

  function toggleChat() {
    if (window.innerWidth > 1100) setChatOpen(!chatOpen);
    else setPanel(panel === 'chat' ? undefined : 'chat');
  }

  return (
    <div className={`app ${chatOpen ? 'with-chat' : ''}`} data-panel={panel}>
      <header>
        <button className="menu" onClick={() => setPanel(panel === 'menu' ? undefined : 'menu')}>Menu</button>
        <a href="#/" className="brand">Workspace</a>
        <button className="push" onClick={toggleChat}>Claude</button>
        <button onClick={() => void api('POST', '/logout').then(() => window.dispatchEvent(new Event('signed-out')))}>Sign out</button>
      </header>
      <aside className="sidebar"><Sidebar refresh={refresh} current={route} pageId={pageId} onChanged={changed} /></aside>
      <main>
        {pageId ? <PageEditor key={pageId} id={pageId} refresh={refresh} onChanged={changed} onDirty={(d) => (dirty.current = d)} />
          : kind === 'board' && id ? <Board key={id} id={id} refresh={refresh} onChanged={changed} />
          : <Services refresh={refresh} />}
      </main>
      <aside className="assistant"><ChatPanel pageId={pageId} onChanged={changed} /></aside>
    </div>
  );
}
