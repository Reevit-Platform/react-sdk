/**
 * ConfirmingPanel
 * The provider said paid and the backend has not agreed yet. Shows the receipt that
 * is about to arrive as placeholders, and says so when the provider is slow. It never
 * shows progress: the checkout cannot know how far along the provider is.
 */

import { useEffect, useState } from 'react';
import { CONFIRMING_PHASES, SHIMMER_ROWS, confirmingCopy, type ConfirmingKind, type ConfirmingPhase } from '../utils/confirming';
import { Scope } from './Scope';

export function ConfirmingPanel({ provider, kind = 'payment' }: { provider: string; kind?: ConfirmingKind }) {
  const [phase, setPhase] = useState<ConfirmingPhase>('checking');

  useEffect(() => {
    const timers = CONFIRMING_PHASES.map(([next, ms]) => setTimeout(() => setPhase(next), ms));
    return () => timers.forEach(clearTimeout);
  }, []);

  const { title, message } = confirmingCopy(phase, provider, kind);

  return (
    <Scope>
      <div className="reevit-confirming" data-reevit="confirming" data-phase={phase}>
        <div className="reevit-confirming-text">
          <h2 className="reevit-panel-title" tabIndex={-1} data-reevit="panel-title">{title}</h2>
          <p className="reevit-text">{message}</p>
        </div>
        <div className="reevit-shimmer" aria-hidden="true">
          {SHIMMER_ROWS.map(([left, right]) => (
            <div key={left}><i style={{ width: left }} /><i style={{ width: right }} /></div>
          ))}
        </div>
        {/* The shell announces the first title; only later changes are announced here. */}
        <span className="reevit-sr" role="status">{phase === 'checking' || kind === 'charge' ? '' : `${title}. ${message}`}</span>
      </div>
    </Scope>
  );
}
