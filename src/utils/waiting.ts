/** Waits that end in a screen Reevit can draw ahead of time. */
export type WaitingKind = 'list' | 'window' | 'card' | 'bank' | 'prompt';

/** How long a wait runs before the panel says it is slow. The confirming panel uses the same 8 seconds. */
export const WAITING_SLOW_MS = 8_000;

/** Placeholder method rows: label width in px, and how many brand marks sit on the right. */
export const WAITING_ROWS: ReadonlyArray<readonly [number, number]> = [[40, 2], [96, 3], [92, 0]];

export function waitingTitle(kind: WaitingKind, provider: string, opened: boolean): string {
  switch (kind) {
    case 'list':
      return 'Preparing checkout';
    case 'bank':
      return 'Getting account details';
    case 'prompt':
      return 'Sending the prompt';
    default:
      return opened ? `Complete your payment with ${provider}` : `Opening ${provider}`;
  }
}

export function waitingSlow(kind: WaitingKind, provider: string): string {
  if (kind === 'window' || kind === 'card') return `${provider} is taking longer than usual`;
  return kind === 'bank' ? 'The bank is taking longer than usual' : 'This is taking longer than usual';
}
