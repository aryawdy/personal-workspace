import { useEffect, useState, type FormEvent } from 'react';
import type { Page, Revision } from '../../server/db.ts';
import { api, ApiError } from './api.ts';
import { attempt, Markdown, useData } from './ui.tsx';

type Props = { id: number; refresh: number; onChanged: () => void; onDirty: (dirty: boolean) => void };

export function PageEditor({ id, refresh, onChanged, onDirty }: Props) {
  const { data: latest, error } = useData<Page>(`/pages/${id}`, [refresh]);
  const [base, setBase] = useState<Page>();
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [editing, setEditing] = useState(false);
  const [history, setHistory] = useState<Revision[]>();
  const [problem, setProblem] = useState('');

  const dirty = base !== undefined && (title !== base.title || content !== base.content);
  const stale = base !== undefined && latest !== undefined && latest.version > base.version;

  function adopt(page: Page) {
    setBase(page);
    setTitle(page.title);
    setContent(page.content);
    setProblem('');
  }

  // Take the server copy unless there are unsaved edits to protect.
  useEffect(() => {
    if (!latest || dirty || (base && latest.version < base.version)) return;
    if (!base && !latest.content) setEditing(true);
    adopt(latest);
  }, [latest]);

  useEffect(() => {
    onDirty(dirty);
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  useEffect(() => () => onDirty(false), []);

  async function save(event?: FormEvent) {
    event?.preventDefault();
    if (!base || !dirty) return;
    try {
      adopt(await api<Page>('PUT', `/pages/${id}`, { title, content, version: base.version }));
      setHistory(undefined);
      onChanged();
    } catch (e) {
      setProblem(e instanceof ApiError && e.status === 409 ? 'This page changed elsewhere.' : (e as Error).message);
    }
  }

  async function restore(revision: Revision) {
    if (dirty && !confirm('Discard your unsaved edits?')) return;
    await attempt(api<Page>('POST', `/pages/${id}/revisions/${revision.id}/restore`).then((page) => {
      adopt(page);
      setHistory(undefined);
      onChanged();
    }));
  }

  async function remove() {
    if (!confirm(`Delete "${base?.title}" and its history?`)) return;
    await attempt(api('DELETE', `/pages/${id}`).then(() => {
      onDirty(false);
      location.hash = '';
      onChanged();
    }));
  }

  if (error && !base) return <p className="error">{error}</p>;
  if (!base) return null;

  return (
    <form className="editor" onSubmit={save} onKeyDown={(e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        void save();
      }
    }}>
      <div className="toolbar">
        <input className="title" aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} required />
        <button type="button" onClick={() => setEditing(!editing)}>{editing ? 'Preview' : 'Edit'}</button>
        <button type="button" onClick={() => history ? setHistory(undefined) : void attempt(api<Revision[]>('GET', `/pages/${id}/revisions`).then(setHistory))}>History</button>
        <button type="button" className="danger" onClick={remove}>Delete</button>
        <button className="primary" disabled={!dirty}>Save</button>
      </div>
      {(problem || stale) && (
        <p className="banner">
          {problem || 'This page changed elsewhere.'}{' '}
          <button type="button" onClick={() => confirm('Discard your edits and load the latest version?') && latest && void api<Page>('GET', `/pages/${id}`).then(adopt)}>Load latest</button>
        </p>
      )}
      {history && (
        <ul className="history">
          {history.length === 0 && <li>No earlier versions</li>}
          {history.map((r) => (
            <li key={r.id}>
              <details>
                <summary>Before the change by {r.replaced_by}, {new Date(r.created_at).toLocaleString()}</summary>
                <pre>{r.content || '(empty)'}</pre>
                <button type="button" onClick={() => restore(r)}>Restore</button>
              </details>
            </li>
          ))}
        </ul>
      )}
      {editing
        ? <textarea aria-label="Content in Markdown" value={content} onChange={(e) => setContent(e.target.value)} autoFocus />
        : content ? <Markdown text={content} /> : <p className="muted">Empty page</p>}
    </form>
  );
}
