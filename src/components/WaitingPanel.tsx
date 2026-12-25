/**
 * WaitingPanel
 * Every short wait in the checkout, drawn as the screen that comes next: the method
 * list, the provider's window, the card fields, the bank account, the phone prompt.
 * It says so when the wait runs long, and never shows progress it does not know.
 */

import { useEffect, useState } from 'react';
import { WAITING_ROWS, WAITING_SLOW_MS, waitingSlow, waitingTitle, type WaitingKind } from '../utils/waiting';
import { Scope } from './Scope';

interface WaitingPanelProps {
  kind: WaitingKind;
  /** Provider name, for `window` and `card`. */
  provider?: string;
  /** Provider mark, for `window`. */
  logo?: string;
  /** The provider's window is up, so the wait is now the buyer's and is never "slow". */
  opened?: boolean;
  amountText?: string;
  /** The bank details will include an account name. */
  accountName?: boolean;
}

export function WaitingPanel({ kind, provider = '', logo, opened = false, amountText, accountName = false }: WaitingPanelProps) {
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    setSlow(false);
    if (opened) return;
    const timer = setTimeout(() => setSlow(true), WAITING_SLOW_MS);
    return () => clearTimeout(timer);
  }, [kind, opened]);

  const title = waitingTitle(kind, provider, opened);
  const late = slow ? waitingSlow(kind, provider) : '';

  return (
    <Scope>
      <div className="reevit-waiting" data-reevit="waiting" data-kind={kind} data-slow={slow ? '' : undefined}>
        {kind === 'list' && (
          <>
            <h2 className="reevit-sr" tabIndex={-1} data-reevit="panel-title">{title}</h2>
            <ul className="reevit-list-ph reevit-sweep" aria-hidden="true">
              {WAITING_ROWS.map(([label, marks]) => (
                <li key={label}>
                  <i className="reevit-ph" style={{ width: label }} />
                  <span>{Array.from({ length: marks }, (_, i) => <i key={i} className="reevit-ph" />)}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        {kind === 'window' && (
          <div className="reevit-window">
            <p data-reevit="status" role="status">
              {logo && <img src={logo} alt="" />}
              {late || title}
            </p>
            <div className="reevit-sweep" aria-hidden="true">
              <i className="reevit-ph" /><i className="reevit-ph" /><i className="reevit-ph" />
            </div>
          </div>
        )}
        {kind === 'card' && (
          <div aria-hidden="true">
            <div className="reevit-card-ph">
              {['Card number', 'Expiry', 'CVC'].map((label) => (
                <div key={label} className="reevit-field">
                  <label>{label}</label>
                  <div className="reevit-sweep"><i className="reevit-ph" /></div>
                </div>
              ))}
            </div>
            <button type="button" className="reevit-cta" disabled>Pay {amountText}</button>
          </div>
        )}
        {kind === 'bank' && (
          <ul className="reevit-bank" aria-hidden="true">
            <li>
              <div className="reevit-bank-cell">
                <small>Bank</small>
                <div className="reevit-sweep"><i className="reevit-ph" style={{ width: 92 }} /></div>
              </div>
            </li>
            <li>
              <div className="reevit-bank-cell">
                <small>Account number</small>
                <div className="reevit-sweep"><i className="reevit-ph" style={{ width: 128 }} /></div>
              </div>
              <span className="reevit-copy-ph reevit-sweep"><i className="reevit-ph" /></span>
            </li>
            {accountName && (
              <li>
                <div className="reevit-bank-cell">
                  <small>Account name</small>
                  <div className="reevit-sweep"><i className="reevit-ph" style={{ width: 150 }} /></div>
                </div>
              </li>
            )}
            <li>
              <div className="reevit-bank-cell">
                <small>Amount</small>
                <span className="reevit-bank-value reevit-mono">{amountText}</span>
              </div>
            </li>
          </ul>
        )}
        {kind === 'prompt' && (
          <>
            <h2 className="reevit-panel-title" tabIndex={-1} data-reevit="panel-title">{title}</h2>
            <div className="reevit-bar reevit-bar--run" aria-hidden="true"><i /></div>
          </>
        )}
        {kind !== 'window' && <div role="status">{late && <p className="reevit-text">{late}</p>}</div>}
      </div>
    </Scope>
  );
}
