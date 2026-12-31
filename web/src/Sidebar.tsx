import { useState, type FormEvent } from 'react';
import { SECTION_NAMES, SECTION_LIST } from './sections.ts';
import type { Board, Page, PageSummary, Section } from '../../server/db.ts';
import { api } from './api.ts';
import { AddForm, attempt, useData } from './ui.tsx';

type Props = { refresh: number; current: string; pageId: number | null; onChanged: () => void };

export function Sidebar({ refresh, current, pageId, onChanged }: Props) {
  const { data: pages = [] } = useData<PageSummary[]>('/pages', [refresh]);
  const { data: boards = [] } = useData<Board[]>('/boards', [refresh]);
  const { data: templates = [] } = useData<{ key: string; label: string }[]>('/pages/templates', []);
  const [query, setQuery] = useState('');
  const { data: found } = useData<(PageSummary & { snippet: string })[]>(`/pages/search?q=${encodeURIComponent(query)}`, [refresh]);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [section, setSection] = useState<Section>('projects');
  const [template, setTemplate] = useState('blank');
  const [child, setChild] = useState(false);

  async function create(event: FormEvent) {
    event.preventDefault();
    await attempt(api<Page>('POST', '/pages', { title, section, template, parent_id: child ? pageId : null }).then((page) => {
      setCreating(false);
      setTitle('');
      onChanged();
      location.hash = `#/page/${page.id}`;
    }));
  }

  const link = (hash: string, label: string) => (
    <a href={hash} aria-current={current === hash ? 'page' : undefined}>{label}</a>
  );

  const tree = (list: PageSummary[], parent: number | null) => {
    const children = list.filter((p) => p.parent_id === parent);
    if (children.length === 0) return null;
    return <ul>{children.map((p) => <li key={p.id}>{link(`#/page/${p.id}`, p.title)}{tree(list, p.id)}</li>)}</ul>;
  };

  return (
    <div className="stack">
      <input type="search" aria-label="Search pages" placeholder="Search pages" value={query} onChange={(e) => setQuery(e.target.value)} />
      {query ? (
        <ul>
          {found?.map((p) => <li key={p.id}>{link(`#/page/${p.id}`, p.title)}<p className="muted">{p.snippet}</p></li>)}
          {found?.length === 0 && <li className="muted">No matches</li>}
        </ul>
      ) : (
        <>
          <button onClick={() => setCreating(!creating)} aria-expanded={creating}>New page</button>
          {creating && (
            <form className="stack panel" onSubmit={create}>
              <input aria-label="Page title" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} required autoFocus />
              <select aria-label="Section" value={section} disabled={child && pageId !== null} onChange={(e) => setSection(e.target.value as Section)}>
                {SECTION_LIST.map((s) => <option key={s} value={s}>{SECTION_NAMES[s]}</option>)}
              </select>
              <select aria-label="Template" value={template} onChange={(e) => setTemplate(e.target.value)}>
                {templates.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
              </select>
              {pageId !== null && (
                <label className="row"><input type="checkbox" checked={child} onChange={(e) => setChild(e.target.checked)} />Inside current page</label>
              )}
              <button className="primary">Create</button>
            </form>
          )}
          <nav>
            <ul>
              <li><a href="#/" aria-current={/^#\/(page|board|services)/.test(current) ? undefined : 'page'}>Agents</a></li>
              <li>{link('#/services', 'Homelab services')}</li>
            </ul>
            {SECTION_LIST.map((s) => (
              <section key={s}>
                <h2>{SECTION_NAMES[s]}</h2>
                {tree(pages.filter((p) => p.section === s), null)}
              </section>
            ))}
            <section>
              <h2>Boards</h2>
              <ul>{boards.map((b) => <li key={b.id}>{link(`#/board/${b.id}`, b.name)}</li>)}</ul>
              <AddForm placeholder="New board" button="Add" onAdd={(name) => api<Board>('POST', '/boards', { name }).then((b) => {
                onChanged();
                location.hash = `#/board/${b.id}`;
              })} />
            </section>
          </nav>
        </>
      )}
    </div>
  );
}
