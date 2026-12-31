// Painted wooden pegs. The chat decides the paint and the hat, so the same chat always looks the same.
const PAINT = ['#d9583f', '#3a6fc9', '#8a56b8', '#2b8f7d', '#c9477f', '#5b6f2e'];
const WOOD = '#ecc99b';

function Hat({ kind }: { kind: number }) {
  switch (kind) {
    case 0: return <><path d="M10 15c0-16 24-16 24 0Z" fill="#2f6a58" /><rect x="9" y="13" width="26" height="4.5" rx="2.2" fill="#f3efe4" /><circle cx="22" cy="2.6" r="2.8" fill="#f3efe4" /></>;
    case 1: return <><path d="M10.5 14c0-14 23-14 23 0Z" fill="#e9a21c" /><rect x="7" y="12.4" width="30" height="3.4" rx="1.7" fill="#c98508" /></>;
    case 2: return <><path d="M22 8V2" stroke="#3f7d3a" strokeWidth="2" /><path d="M22 4c1-5 7-5 9-3-1 4-6 6-9 3ZM22 5c-1-4-6-4-8-2 1 3 5 5 8 2Z" fill="#5da352" /></>;
    case 3: return <><path d="M10 18c-1-18 25-18 24 0" fill="none" stroke="#66788f" strokeWidth="2.6" /><rect x="7.5" y="14" width="5" height="9" rx="2.5" fill="#66788f" /><rect x="31.5" y="14" width="5" height="9" rx="2.5" fill="#66788f" /></>;
    default: return <path d="M10 19C8 3 36 3 34 19c-3-6-8-8-12-8s-9 2-12 8Z" fill="#5a3524" />;
  }
}

export function Figure({ chat, back = false, asleep = false, headOnly = false }: { chat: number; back?: boolean; asleep?: boolean; headOnly?: boolean }) {
  const paint = PAINT[chat % PAINT.length]!;
  return (
    <svg className="figure" viewBox={headOnly ? '4 -1 36 36' : '0 -1 44 68'} aria-hidden="true">
      {!headOnly && <ellipse cx="22" cy="62" rx="17" ry="4.5" fill="#000" opacity="0.16" />}
      <path d="M7 58C7 40 12 27 22 27s15 13 15 31c0 6-30 6-30 0Z" fill={paint} />
      <path d="M27 28c7 4 10 15 10 30 0 3-6 4.5-12 4.5C31 52 31 38 27 28Z" fill="#000" opacity="0.14" />
      {!headOnly && (
        <g className="arms" fill={paint} stroke="#0003" strokeWidth="0.8">
          {back
            ? <><rect x="4" y="26" width="6" height="17" rx="3" transform="rotate(12 7 40)" /><rect x="34" y="26" width="6" height="17" rx="3" transform="rotate(-12 37 40)" /></>
            : <><rect x="5" y="36" width="6" height="15" rx="3" transform="rotate(10 8 38)" /><rect x="33" y="36" width="6" height="15" rx="3" transform="rotate(-10 36 38)" /></>}
        </g>
      )}
      <circle cx="22" cy="18" r="12" fill={WOOD} />
      {!back && (asleep
        ? <path d="M15.5 20q2 2 4 0M24.5 20q2 2 4 0" fill="none" stroke="#3a2a1a" strokeWidth="1.5" strokeLinecap="round" />
        : <g fill="#3a2a1a"><circle cx="17.5" cy="20" r="1.7" /><circle cx="26.5" cy="20" r="1.7" /></g>)}
      <Hat kind={chat % 5} />
    </svg>
  );
}
