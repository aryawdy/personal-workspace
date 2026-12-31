import { useState } from 'react';
import type { Run } from '../../server/db.ts';
import { Command } from './Command.tsx';
import { activity, duration, elapsed, isActive, KINDS, loadOlderRuns, modelName, openStep, stepName, useFeed, useNow } from './feed.ts';
import { Figure } from './Figure.tsx';
import { Room } from './Room.tsx';
import { attempt } from './ui.tsx';

const FILTERS = { all: 'All', active: 'Active', failed: 'Failed' };
type Props = { selected: number | null; onOpen: (run: Run) => void; onNew: () => void };

export function Agents({ selected, onOpen, onNew }: Props) {
  const { runs, commands, status, more } = useFeed();
  const [filter, setFilter] = useState<keyof typeof FILTERS>('all');
  const now = useNow(runs.some(isActive));
  const asking = runs.flatMap((run) => (commands[run.id] ?? []).filter((c) => c.status === 'waiting').map((card) => ({ run, card })));
  const shown = runs.filter((run) => filter === 'all' || (filter === 'active' ? isActive(run) : run.status === 'failed'));

  return (
    <div className="agents">
      <div className="toolbar">
        <h1>Agents</h1>
        <button className="primary" onClick={onNew}>New agent</button>
      </div>
      {status === 'offline' && <p className="banner" role="alert">Connection lost. Agents keep working; trying to reconnect.</p>}
      {asking.length > 0 && (
        <section className="asking" aria-label="Needs you">
          {asking.map(({ run, card }) => (
            <article key={card.id}>
              <button className="who" onClick={() => onOpen(run)}><Figure chat={run.conversation_id} headOnly /><span>{run.prompt}</span></button>
              <Command card={card} live />
            </article>
          ))}
        </section>
      )}
      <Room runs={runs} selected={selected} onOpen={onOpen}>
        {status !== 'loading' && runs.length === 0 && <p className="nobody">Nobody is working yet. Give an agent something to do and it will show up here.</p>}
      </Room>
      {runs.length > 0 && (
        <section>
          <div className="toolbar">
            <h2>Runs</h2>
            <div className="segmented" role="group" aria-label="Show">
              {Object.entries(FILTERS).map(([key, label]) => (
                <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key as keyof typeof FILTERS)}>{label}</button>
              ))}
            </div>
          </div>
          {shown.length === 0 && <p className="muted">{filter === 'active' ? 'No agent is working right now.' : 'No failed runs.'}</p>}
          <ul className="runs">
            {shown.map((run) => <Row key={run.id} run={run} now={now} current={selected === run.conversation_id} onOpen={onOpen} />)}
          </ul>
          {more && <button onClick={() => void attempt(loadOlderRuns())}>Load older runs</button>}
        </section>
      )}
    </div>
  );
}

function Row({ run, now, current, onOpen }: { run: Run; now: number; current: boolean; onOpen: (run: Run) => void }) {
  const time = elapsed(run, now);
  return (
    <li>
      <button className="run" data-status={run.status} aria-current={current || undefined} onClick={() => onOpen(run)}>
        <Figure chat={run.conversation_id} headOnly asleep={!isActive(run)} />
        <span className="what">
          <strong>{run.prompt}</strong>
          <span className="muted">{run.status === 'done' ? [modelName(run.model), when(run.started_at)].filter(Boolean).join(', ') : run.error || activity(run)}</span>
        </span>
        <Tape run={run} now={now} />
        <span className="time">{time === null ? 'Cut off' : duration(time)}</span>
      </button>
    </li>
  );
}

function when(iso: string): string {
  const date = new Date(iso);
  const today = date.toDateString() === new Date().toDateString();
  return date.toLocaleString([], today ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** Where the time of one run went. The plain track is thinking and writing. */
export function Tape({ run, now }: { run: Run; now: number }) {
  const start = Date.parse(run.started_at);
  const total = elapsed(run, now) || 1;
  return (
    <span className="tape" data-active={isActive(run) || undefined}>
      {elapsed(run, now) !== null && run.steps.map((step) => {
        const from = Date.parse(step.started_at) - start;
        const length = (step.ended_at ? Date.parse(step.ended_at) : now) - start - from;
        return (
          <span key={step.id} data-kind={step.kind} data-failed={step.failed || undefined} title={`${stepName(step)}, ${duration(length)}`}
            style={{ left: `${Math.min(99, (from / total) * 100)}%`, width: `${Math.max(0, Math.min(100, (length / total) * 100))}%` }} />
        );
      })}
    </span>
  );
}

/** Everything one run did, in order, with the thinking in between. */
export function Steps({ run }: { run: Run }) {
  const now = useNow(isActive(run));
  const start = Date.parse(run.started_at);
  const time = elapsed(run, now);
  const rows: { key: string; at: number; length: number; name: string; summary: string; kind: string; state: string }[] = [];
  let reached = start;
  const think = (until: number, open = false) => {
    if (until - reached >= 1000 || open) rows.push({ key: `think-${reached}`, at: reached - start, length: until - reached, name: 'Thinking', summary: '', kind: 'thinking', state: open ? 'open' : 'ended' });
  };
  for (const step of run.steps) {
    const from = Date.parse(step.started_at);
    const until = step.ended_at ? Date.parse(step.ended_at) : now;
    think(from);
    rows.push({
      key: step.id, at: from - start, length: until - from, name: step.kind === 'wait' ? (step.ended_at ? (step.failed ? 'Not approved' : 'Approved') : 'Waiting for you') : stepName(step),
      summary: step.summary, kind: step.kind, state: !step.ended_at ? 'open' : step.failed ? 'failed' : 'ended',
    });
    reached = Math.max(reached, until);
  }
  if (time !== null && !openStep(run)) think(start + time, isActive(run));
  const facts = [
    ['Status', activity(run)],
    ['Time', time === null ? 'Unknown' : duration(time)],
    ['Model', [modelName(run.model) || 'Default', run.effort && `${run.effort} effort`].filter(Boolean).join(', ')],
    ...(run.output_tokens ? [['Tokens', `${run.input_tokens.toLocaleString()} read, ${run.output_tokens.toLocaleString()} written`]] : []),
  ];
  return (
    <div className="steps">
      <p className="prompt">{run.prompt}</p>
      <dl>{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      {run.error && <p className="banner">{run.error}</p>}
      <ol>
        {rows.map((row) => (
          <li key={row.key} data-kind={row.kind} data-state={row.state}>
            <span className="at">{duration(row.at)}</span>
            <span className="what">
              <strong>{row.name}{row.state === 'failed' && row.kind !== 'wait' && ' (failed)'}</strong>
              {row.summary && <span className="muted">{row.summary}</span>}
              <span className="sr">{KINDS[row.kind as keyof typeof KINDS]}</span>
            </span>
            <span className="time">{duration(row.length)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
