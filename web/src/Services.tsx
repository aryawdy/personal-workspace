import { useEffect, useState, type FormEvent } from 'react';
import type { Service } from '../../server/db.ts';
import { api } from './api.ts';
import { attempt, useData, useStored } from './ui.tsx';

const EMPTY = { name: '', url: '', host: '', tags: '', notes: '' };
type Draft = typeof EMPTY & { id?: number };

export function Services({ refresh }: { refresh: number }) {
  const { data: services, error, reload } = useData<Service[]>('/services', [refresh]);
  const [draft, setDraft] = useState<Draft>();
  const [filter, setFilter] = useState('');
  const [checking, setChecking] = useState(false);
  const [previews, setPreviews] = useStored('service-previews');

  useEffect(() => {
    const timer = setInterval(reload, 30_000);
    return () => clearInterval(timer);
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    const { id, ...fields } = draft!;
    await attempt(api(id ? 'PATCH' : 'POST', id ? `/services/${id}` : '/services', fields).then(() => {
      setDraft(undefined);
      reload();
    }));
  }

  async function check() {
    setChecking(true);
    await attempt(api('POST', '/services/check').then(reload));
    setChecking(false);
  }

  const shown = services?.filter((s) => `${s.name} ${s.host} ${s.tags}`.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div>
      <div className="toolbar">
        <h1>Homelab</h1>
        <input type="search" aria-label="Filter services" placeholder="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button aria-pressed={previews === 'on'} onClick={() => setPreviews(previews === 'on' ? '' : 'on')}>
          {previews === 'on' ? 'Hide previews' : 'Show previews'}
        </button>
        <button onClick={check} disabled={checking}>{checking ? 'Checking…' : 'Check now'}</button>
        <button className="primary" onClick={() => setDraft({ ...EMPTY })}>Add service</button>
      </div>
      {error && <p className="error">{error}</p>}
      {draft && (
        <form className="stack panel" onSubmit={save}>
          {(['name', 'url', 'host', 'tags'] as const).map((field) => (
            <label key={field}>
              {{ name: 'Name', url: 'URL', host: 'Host', tags: 'Tags' }[field]}
              <input value={draft[field]} required={field === 'name'} type={field === 'url' ? 'url' : 'text'}
                onChange={(e) => setDraft({ ...draft, [field]: e.target.value })} />
            </label>
          ))}
          <label>Notes<textarea rows={4} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} /></label>
          <div className="row">
            <button className="primary">Save</button>
            <button type="button" onClick={() => setDraft(undefined)}>Cancel</button>
          </div>
        </form>
      )}
      {services?.length === 0 && !draft && <p className="muted">No services yet</p>}
      <ul className="services">
        {shown?.map((s) => (
          <li key={s.id} className="panel">
            <div className="row">
              <span className={`dot ${s.status}`} role="img" aria-label={s.status} title={s.status} />
              <strong>{s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.name}</a> : s.name}</strong>
              <span className="muted push">{s.status === 'down' ? 'down' : s.status === 'warn' ? 'unhealthy' : s.latency_ms !== null ? `${s.latency_ms} ms` : s.status === 'up' ? 'running' : ''}</span>
            </div>
            {(s.host || s.tags) && <p className="muted">{[s.host, s.tags].filter(Boolean).join(' · ')}</p>}
            {s.detail && <p className="muted">{s.detail}</p>}
            {previews === 'on' && s.url && !(s.on_server && s.status === 'down') && <Preview key={s.url} service={s} />}
            {s.notes && <p className="notes">{s.notes}</p>}
            <div className="row">
              <button onClick={() => setDraft({ id: s.id, name: s.name, url: s.url, host: s.host, tags: s.tags, notes: s.notes })}>Edit</button>
              <button className="danger" onClick={() => confirm(`Delete "${s.name}"?`) && void attempt(api('DELETE', `/services/${s.id}`).then(reload))}>Delete</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

type PreviewInfo = { urls: string[]; blocked: boolean };

/** Whether this browser gets any answer from the address. The answer itself is not readable. */
const canOpen = (url: string) =>
  fetch(url, { mode: 'no-cors', credentials: 'omit', signal: AbortSignal.timeout(6000) }).then(() => true, () => false);

function Preview({ service }: { service: Service }) {
  const [url, setUrl] = useState('');
  const [message, setMessage] = useState('Loading preview…');

  useEffect(() => {
    let current = true;
    (async () => {
      const { urls, blocked } = await api<PreviewInfo>('GET', `/services/${service.id}/preview`);
      if (blocked) return setMessage('This site does not allow previews.');
      const open = await Promise.all(urls.map(canOpen));
      if (!current) return;
      const found = urls.find((_, i) => open[i]);
      if (found) setUrl(found);
      else setMessage(`This browser cannot open ${urls.map((u) => new URL(u).host).join(' or ')}.`);
    })().catch((error: Error) => setMessage(error.message));
    return () => { current = false; };
  }, [service.id, service.on_server]);

  if (!url) return <p className="muted">{message}</p>;
  return (
    <div className="preview">
      {/* Sandboxed so it cannot navigate the workspace away. credentialless (Chrome, Edge) loads it without cookies,
          which are otherwise shared with other ports on the same host. */}
      <iframe {...{ credentialless: 'true' }} src={url} title={`Preview of ${service.name}`} loading="lazy" referrerPolicy="no-referrer"
        sandbox="allow-scripts allow-same-origin" tabIndex={-1} />
    </div>
  );
}
