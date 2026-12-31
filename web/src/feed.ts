import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Run, Step, StepKind } from '../../server/db.ts';
import type { CommandCard } from '../../server/remote.ts';
import type { RunEvent } from '../../server/runs.ts';
import { MODELS } from '../../server/claude/models.ts';
import { api } from './api.ts';

const PAGE = 50;
type Feed = {
  /** Newest first. */
  runs: Run[];
  /** Commands of runs that are still going. */
  commands: Record<number, CommandCard[]>;
  status: 'loading' | 'live' | 'offline';
  more: boolean;
};

// One feed for the whole window, outside React so that streamed text only re-renders what shows it.
let feed: Feed = { runs: [], commands: {}, status: 'loading', more: false };
let skew = 0;
const texts = new Map<number, string>();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
function update(change: Partial<Feed>) {
  feed = { ...feed, ...change };
  listeners.forEach((listener) => listener());
}
function merge(runs: Run[]): Run[] {
  const byId = new Map(feed.runs.map((run) => [run.id, run]));
  for (const run of runs) byId.set(run.id, run);
  return [...byId.values()].sort((a, b) => b.id - a.id);
}

export const useFeed = () => useSyncExternalStore(subscribe, () => feed);
export const useRunText = (id: number) => useSyncExternalStore(subscribe, () => texts.get(id) ?? '');

/** Reloads the first page, which also drops runs whose chat was deleted. */
export async function reloadRuns() {
  const runs = await api<Run[]>('GET', '/runs');
  // A run that moved on while this was loading keeps its newer state.
  const known = new Map(feed.runs.map((run) => [run.id, run]));
  update({ runs: runs.map((run) => (isActive(run) && known.get(run.id)) || run), more: runs.length === PAGE });
}

export async function loadOlderRuns() {
  const older = await api<Run[]>('GET', `/runs?before=${feed.runs.at(-1)?.id ?? ''}`);
  update({ runs: merge(older), more: older.length === PAGE });
}

/** Puts a run you just started on screen without waiting for the event. */
export const addRun = (run: Run) => {
  if (!feed.runs.some((r) => r.id === run.id)) update({ runs: merge([run]) });
};

/** Follows every run until the returned function is called. `onChanged` fires when Claude may have changed content. */
export function followRuns(onChanged: () => void) {
  const source = new EventSource('/api/runs/events');
  source.onerror = () => update({ status: 'offline' });
  source.onmessage = ({ data }) => {
    const event = JSON.parse(data) as RunEvent;
    if (event.type === 'snapshot') {
      skew = Date.parse(event.now) - Date.now();
      for (const live of event.live) texts.set(live.run.id, live.text);
      update({ status: 'live', runs: merge(event.live.map((l) => l.run)), commands: Object.fromEntries(event.live.map((l) => [l.run.id, l.commands])) });
      void reloadRuns().catch(() => {});
    } else if (event.type === 'text') {
      texts.set(event.run_id, (texts.get(event.run_id) ?? '') + event.text);
      listeners.forEach((listener) => listener());
    } else if (event.type === 'command') {
      const cards = feed.commands[event.run_id] ?? [];
      const known = cards.some((c) => c.id === event.command.id);
      update({ commands: { ...feed.commands, [event.run_id]: known ? cards.map((c) => (c.id === event.command.id ? event.command : c)) : [...cards, event.command] } });
    } else {
      const { [event.run.id]: _ended, ...others } = feed.commands;
      update({ runs: merge([event.run]), ...(!isActive(event.run) && { commands: others }) });
      if (!isActive(event.run) || event.run.steps.some((s) => s.ended_at && /^(create|add|update)/.test(s.name))) onChanged();
    }
  };
  return () => {
    source.close();
    texts.clear();
    feed = { runs: [], commands: {}, status: 'loading', more: false };
  };
}

// ---- describing runs

export const KINDS: Record<StepKind, string> = { pages: 'Pages', boards: 'Boards', web: 'Web', homelab: 'Homelab', wait: 'Needs you', other: 'Other' };

export const isActive = (run: Run) => run.status === 'running' || run.status === 'waiting';
export const openStep = (run: Run) => run.steps.findLast((s) => !s.ended_at);

const NAMES: Record<string, string> = { WebSearch: 'Search the web', WebFetch: 'Read web page' };
export const stepName = (step: Step) => NAMES[step.name] ?? step.name.charAt(0).toUpperCase() + step.name.slice(1);

export function activity(run: Run): string {
  if (run.status === 'waiting') return 'Needs your approval';
  if (run.status === 'done') return 'Finished';
  if (run.status === 'failed') return 'Failed';
  if (run.status === 'stopped') return 'Stopped';
  const step = openStep(run);
  return step ? `${stepName(step)}${step.summary && `: ${step.summary}`}` : 'Thinking';
}

export const modelName = (id: string) => MODELS.find((m) => m.id === id)?.name ?? id;

export function duration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
  return `${Math.floor(seconds / 3600)}h ${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')}m`;
}

/** The server's clock, ticking every second while `active`. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now() + skew);
  useEffect(() => {
    if (!active) return;
    setNow(Date.now() + skew);
    const timer = setInterval(() => setNow(Date.now() + skew), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/** Milliseconds, or null for a run that was cut off at an unknown time. */
export const elapsed = (run: Run, now: number) =>
  run.ended_at ? Date.parse(run.ended_at) - Date.parse(run.started_at) : isActive(run) ? Math.max(0, now - Date.parse(run.started_at)) : null;
