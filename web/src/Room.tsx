import { Fragment, type CSSProperties, type ReactNode } from 'react';
import type { Run, Service, StepKind } from '../../server/db.ts';
import { activity, isActive, KINDS, openStep } from './feed.ts';
import { Figure } from './Figure.tsx';
import { useData, useStored } from './ui.tsx';

// An isometric room. x runs along the right wall, y along the left wall, z is up.
const W = 760;
const H = 500;
const DEPTH = { x: 12, y: 8 };
const px = (x: number, y: number) => 308 + (x - y) * 36;
const py = (x: number, y: number, z = 0) => 132 + (x + y) * 17 - z * 36;
const points = (...list: [number, number, number][]) => list.map(([x, y, z]) => `${px(x, y)},${py(x, y, z)}`).join(' ');

type BoxProps = { x: number; y: number; z?: number; w: number; d: number; h: number; fill: string };
function Box({ x, y, z = 0, w, d, h, fill }: BoxProps) {
  const [X, Y, Z] = [x + w, y + d, z + h];
  const left = points([x, Y, z], [X, Y, z], [X, Y, Z], [x, Y, Z]);
  const right = points([X, y, z], [X, Y, z], [X, Y, Z], [X, y, Z]);
  return (
    <g style={{ fill }}>
      <polygon points={points([x, y, Z], [X, y, Z], [X, Y, Z], [x, Y, Z])} />
      <polygon points={left} /><polygon points={left} className="shade-1" />
      <polygon points={right} /><polygon points={right} className="shade-2" />
    </g>
  );
}

/** A flat panel standing along x, such as the front of a cabinet. */
const Panel = ({ x, y, z, w, h, fill }: { x: number; y: number; z: number; w: number; h: number; fill: string }) =>
  <polygon points={points([x, y, z], [x + w, y, z], [x + w, y, z + h], [x, y, z + h])} style={{ fill }} />;
/** The same along y, for the left wall. */
const SidePanel = ({ y, z, w, h, fill }: { y: number; z: number; w: number; h: number; fill: string }) =>
  <polygon points={points([0, y, z], [0, y + w, z], [0, y + w, z + h], [0, y, z + h])} style={{ fill }} />;

const BOOKS = ['#d9583f', '#e7dfcb', '#3a6fc9', '#26433a', '#e9a21c', '#f3efe4', '#2b8f7d', '#c9477f'];
function Shelf() {
  return (
    <g>
      <Box x={0.9} y={0} w={3} d={0.7} h={2.5} fill="var(--wood)" />
      {[0.15, 0.93, 1.71].map((z, row) => (
        <g key={z}>
          <Panel x={1.02} y={0.7} z={z} w={2.76} h={0.66} fill="var(--wood-dark)" />
          {Array.from({ length: 12 - row * 2 }, (_, i) => (
            <Panel key={i} x={1.08 + i * 0.22} y={0.7} z={z} w={0.18} h={0.42 + ((i * 7 + row * 5) % 4) * 0.05} fill={BOOKS[(i * 3 + row * 2) % BOOKS.length]!} />
          ))}
        </g>
      ))}
    </g>
  );
}

function WallBoard() {
  return (
    <g>
      <Panel x={4.9} y={0} z={1} w={3} h={1.8} fill="var(--wood)" />
      <Panel x={5} y={0} z={1.08} w={2.8} h={1.64} fill="var(--board)" />
      {[3, 2, 4].map((cards, column) => Array.from({ length: cards }, (_, i) => (
        <Panel key={`${column}-${i}`} x={5.14 + column * 0.9} y={0} z={2.32 - i * 0.36} w={0.72} h={0.27} fill={['#f2c14b', '#f08a72', '#8fc7e8'][column]!} />
      )))}
    </g>
  );
}

const LED = { up: '#5fe08f', warn: '#ffc145', down: '#ff6b5a', unknown: '#7d8a94' };
/** One light for each homelab service, showing its real status. */
function Rack({ services }: { services: Service[] }) {
  return (
    <g>
      {[8.9, 10.15].map((x, rack) => (
        <g key={x}>
          <Box x={x} y={0} w={1.15} d={0.9} h={2.6} fill="var(--rack)" />
          {Array.from({ length: 8 }, (_, row) => (
            <g key={row}>
              <Panel x={x + 0.1} y={0.9} z={2.24 - row * 0.3} w={0.95} h={0.22} fill="var(--rack-unit)" />
              {[0, 1].map((side) => {
                const service = services[row * 4 + rack * 2 + side];
                return service && <circle key={side} cx={px(x + 0.25 + side * 0.24, 0.9)} cy={py(x + 0.25 + side * 0.24, 0.9, 2.35 - row * 0.3)} r="2.3" fill={LED[service.status]} />;
              })}
            </g>
          ))}
        </g>
      ))}
    </g>
  );
}

function WindowAndTelescope() {
  const tip = { x: px(0.95, 5.9), y: py(0.95, 5.9, 1.35) };
  return (
    <g>
      <SidePanel y={2.1} z={0.8} w={3.7} h={2} fill="var(--frame)" />
      <SidePanel y={2.2} z={0.9} w={3.5} h={1.8} fill="var(--sky)" />
      <polygon points={points([0, 2.2, 0.9], [0, 5.7, 0.9], [0, 5.7, 1.25], [0, 4.7, 1.6], [0, 3.9, 1.25], [0, 3.1, 1.75], [0, 2.2, 1.3])} style={{ fill: 'var(--hills)' }} />
      <ellipse cx={px(0, 5)} cy={py(0, 5, 2.25)} rx="8" ry="9" style={{ fill: 'var(--orb)' }} />
      <SidePanel y={3.9} z={0.9} w={0.09} h={1.8} fill="var(--frame)" />
      <g stroke="var(--rack)" strokeWidth="3" strokeLinecap="round">
        {[[0.6, 6.3], [1.4, 6.2], [1, 5.4]].map(([x, y]) => <line key={x} x1={tip.x} y1={tip.y} x2={px(x!, y!)} y2={py(x!, y!)} />)}
      </g>
      <g transform={`translate(${tip.x} ${tip.y}) rotate(38)`}>
        <rect x="-30" y="-7" width="44" height="12" rx="3" fill="#d9583f" /><rect x="-34" y="-8.5" width="9" height="15" rx="2" fill="#f3efe4" /><rect x="12" y="-4" width="10" height="7" rx="2" fill="#2a3340" />
      </g>
    </g>
  );
}

function Plant({ x, y }: { x: number; y: number }) {
  const [cx, cy] = [px(x + 0.3, y + 0.3), py(x + 0.3, y + 0.3, 0.6)];
  return (
    <g>
      <Box x={x} y={y} w={0.6} d={0.6} h={0.6} fill="#d9785a" />
      {[-62, -34, -8, 18, 44, 68].map((angle, i) => (
        <path key={angle} d="M0 0C-8-14-7-32 0-44 7-32 8-14 0 0Z" transform={`translate(${cx} ${cy}) rotate(${angle}) scale(${i % 2 ? 1 : 0.8})`} fill={i % 2 ? '#3f8a55' : '#5da76c'} />
      ))}
    </g>
  );
}

function Backdrop({ services }: { services: Service[] }) {
  const { x: X, y: Y } = DEPTH;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <polygon points={points([0, 0, 0], [0, Y, 0], [0, Y, 3], [0, 0, 3])} style={{ fill: 'var(--wall-left)' }} />
      <polygon points={points([0, 0, 0], [X, 0, 0], [X, 0, 3], [0, 0, 3])} style={{ fill: 'var(--wall-right)' }} />
      <Box x={0} y={0} z={-0.3} w={X} d={Y} h={0.3} fill="var(--floor)" />
      <polygon points={points([4, 1.9, 0], [8.9, 1.9, 0], [8.9, 5.2, 0], [4, 5.2, 0])} style={{ fill: 'var(--carpet)' }} />
      <polygon points={points([8, 6, 0], [11.7, 6, 0], [11.7, 7.6, 0], [8, 7.6, 0])} style={{ fill: 'var(--wait)' }} />
      <WindowAndTelescope />
      <Shelf />
      <WallBoard />
      <Rack services={services} />
      <Plant x={11.2} y={2.2} />
      <Box x={0.9} y={5.7} w={4.4} d={0.4} h={1.2} fill="var(--sofa)" />
      <Box x={1.2} y={6.1} w={3.8} d={0.95} h={0.5} fill="var(--sofa)" />
      <Box x={0.9} y={6.1} w={0.35} d={0.95} h={0.8} fill="var(--sofa)" />
      <Box x={4.95} y={6.1} w={0.35} d={0.95} h={0.8} fill="var(--sofa)" />
    </svg>
  );
}

function Desk() {
  return (
    <svg className="desk" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      {[4.6, 8].map((x) => <Box key={x} x={x} y={3.5} w={0.2} d={1} h={0.95} fill="var(--wood-dark)" />)}
      <Box x={4.4} y={3.4} z={0.95} w={4} d={1.2} h={0.12} fill="var(--wood)" />
      {[4.7, 5.95, 7.2].map((x) => (
        <g key={x}>
          <Panel x={x} y={3.9} z={1.07} w={0.85} h={0.52} fill="var(--laptop)" />
          <circle cx={px(x + 0.42, 3.9)} cy={py(x + 0.42, 3.9, 1.33)} r="2.5" fill="#0003" />
        </g>
      ))}
    </svg>
  );
}

type Place = StepKind | 'thinking' | 'rest';
type Spot = { at: (slot: number) => [number, number, number?]; layer: number; back?: boolean; label: string; sign?: [number, number, number]; tag?: 'above' | 'desk' };
const PLACES: Record<Exclude<Place, 'other'>, Spot> = {
  pages: { at: (i) => [1.4 + i * 1.15, 1.25], layer: 1, back: true, tag: 'above', label: KINDS.pages, sign: [2.4, 0, 3.05] },
  boards: { at: (i) => [5.3 + i * 1.15, 0.9], layer: 1, back: true, tag: 'above', label: KINDS.boards, sign: [6.4, 0, 3.05] },
  homelab: { at: (i) => [9.3 + i * 1.15, 1.5], layer: 1, back: true, label: KINDS.homelab, sign: [10.1, 0, 3.05] },
  web: { at: (i) => [0.95, 4.7 - i * 1.15], layer: 1, back: true, label: KINDS.web, sign: [0, 3.9, 3.05] },
  thinking: { at: (i) => [5.05 + i * 1.25, 3], layer: 1, tag: 'desk', label: 'Thinking' },
  wait: { at: (i) => [9 + i * 1.15, 6.9], layer: 3, label: KINDS.wait, sign: [10.2, 8.7, 0] },
  rest: { at: (i) => [1.75 + i * 1.25, 6.45, 0.5], layer: 3, label: 'Finished', sign: [3.1, 7.7, 0] },
};
const SEATS = 3;

function placeOf(run: Run): keyof typeof PLACES {
  if (run.status === 'waiting') return 'wait';
  if (run.status !== 'running') return 'rest';
  const kind = openStep(run)?.kind ?? 'other';
  return kind === 'other' ? 'thinking' : kind;
}

/** Everyone at work, plus the last few to finish. One figure for each chat. */
function present(runs: Run[]): Run[] {
  const latest = [...new Map([...runs].reverse().map((run) => [run.conversation_id, run])).values()];
  const resting = latest.filter((run) => !isActive(run)).sort((a, b) => b.id - a.id).slice(0, SEATS);
  return [...latest.filter(isActive), ...resting].sort((a, b) => a.conversation_id - b.conversation_id);
}

const position = (x: number, y: number, z = 0) => ({ '--x': (px(x, y) / W) * 100, '--y': (py(x, y, z) / W) * 100 }) as CSSProperties;

export function Room({ runs, selected, onOpen, children }: { runs: Run[]; selected: number | null; onOpen: (run: Run) => void; children?: ReactNode }) {
  const { data: services = [] } = useData<Service[]>('/services', []);
  const [still, setStill] = useStored('room-still');
  const taken = new Map<string, number>();
  const people = present(runs);

  return (
    <div className="room" data-still={still || undefined}>
      <Backdrop services={services} />
      <Desk />
      {Object.entries(PLACES).map(([key, { label, sign }]) => sign && (
        <span key={key} className="sign" data-kind={key} data-floor={sign[2] === 0 || undefined} style={position(...sign)}>{label}</span>
      ))}
      {people.map((run) => {
        const key = placeOf(run);
        const spot = PLACES[key];
        const slot = taken.get(key) ?? 0;
        taken.set(key, slot + 1);
        // A full station starts a second row.
        const [x, y, z] = spot.at(slot % SEATS);
        const row = Math.floor(slot / SEATS) * 0.7;
        const place = position(x + row, y + row, z);
        return (
          <Fragment key={run.conversation_id}>
          <button className="agent" data-status={run.status}
            aria-pressed={selected === run.conversation_id} aria-label={`${run.prompt}. ${activity(run)}`} onClick={() => onOpen(run)}
            style={{ ...place, zIndex: spot.layer * 10 + slot }}>
            <Figure chat={run.conversation_id} back={spot.back} asleep={key === 'rest'} />
            {run.status === 'waiting' && <span className="call" aria-hidden="true">!</span>}
          </button>
          {/* Beside the button, not inside it, so that furniture never covers a name. One name for each station; the rest show on hover. */}
          <span className="tag" data-side={spot.tag} data-quiet={!isActive(run) || slot > 0 || undefined} style={place} aria-hidden="true">{run.prompt}</span>
          </Fragment>
        );
      })}
      <button className="motion" onClick={() => setStill(still ? '' : 'on')}>{still ? 'Resume motion' : 'Pause motion'}</button>
      {children}
    </div>
  );
}
