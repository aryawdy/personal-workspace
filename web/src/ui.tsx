import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { memo, useEffect, useState, type DependencyList, type FormEvent } from 'react';
import { api } from './api.ts';

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const html = DOMPurify.sanitize(marked.parse(text, { async: false, breaks: true }), { FORBID_TAGS: ['style', 'form'] });
  return <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />;
});

/** Loads a GET endpoint and reloads whenever a dependency changes. */
export function useData<T>(path: string, deps: DependencyList) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let current = true;
    api<T>('GET', path).then(
      (result) => current && (setData(result), setError('')),
      (e: Error) => current && setError(e.message),
    );
    return () => {
      current = false;
    };
  }, [path, turn, ...deps]);
  return { data, error, reload: () => setTurn((n) => n + 1) };
}

export function AddForm({ placeholder, button, onAdd }: { placeholder: string; button: string; onAdd: (value: string) => Promise<unknown> }) {
  const [value, setValue] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!value.trim()) return;
    try {
      await onAdd(value.trim());
      setValue('');
    } catch (e) {
      alert((e as Error).message);
    }
  }
  return (
    <form className="row" onSubmit={submit}>
      <input aria-label={placeholder} placeholder={placeholder} value={value} onChange={(e) => setValue(e.target.value)} />
      <button>{button}</button>
    </form>
  );
}

/** A string remembered in this browser. */
export function useStored(key: string) {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? '');
  const store = (next: string) => {
    localStorage.setItem(key, next);
    setValue(next);
  };
  return [value, store] as const;
}

export const attempt = (work: Promise<unknown>) => work.catch((e: Error) => alert(e.message));
