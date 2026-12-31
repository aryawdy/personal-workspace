import { useState } from 'react';
import type { CommandCard } from '../../server/remote.ts';
import { api } from './api.ts';
import { attempt } from './ui.tsx';

const STATES = { waiting: 'Not answered', running: 'Running…', done: 'Done', denied: 'Not run' };

/** `live` is false for commands read back from history, which can no longer be answered. */
export function Command({ card, live }: { card: CommandCard; live: boolean }) {
  const [sent, setSent] = useState(false);
  function decide(approve: boolean) {
    setSent(true);
    void attempt(api('POST', `/chat/approvals/${card.id}`, { approve })).finally(() => setSent(false));
  }
  const asking = live && card.status === 'waiting';
  return (
    <div className="command" data-asking={asking || undefined}>
      {card.reason && <p>{card.reason}</p>}
      <pre>{card.command}</pre>
      {asking ? (
        <div className="row">
          <button type="button" className="primary" disabled={sent} onClick={() => decide(true)}>Approve</button>
          <button type="button" disabled={sent} onClick={() => decide(false)}>Deny</button>
        </div>
      ) : (
        <p className="muted">{STATES[card.status]}{card.exit !== null && `, exit ${card.exit}`}</p>
      )}
      {card.output && <details><summary>Output</summary><pre className="output">{card.output}</pre></details>}
    </div>
  );
}
