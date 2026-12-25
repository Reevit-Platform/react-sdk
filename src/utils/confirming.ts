/** What the confirming panel says, by how long the buyer has waited. */
export type ConfirmingPhase = 'checking' | 'slow' | 'long';

/** When each later phase begins, in ms after the panel appears. */
export const CONFIRMING_PHASES: ReadonlyArray<readonly [ConfirmingPhase, number]> = [
  ['slow', 8_000],
  ['long', 45_000],
];

/** Widths of the placeholder receipt lines, in px. */
export const SHIMMER_ROWS: ReadonlyArray<readonly [number, number]> = [[62, 118], [48, 84], [74, 136]];

export function confirmingCopy(phase: ConfirmingPhase, provider: string): { title: string; message: string } {
  switch (phase) {
    case 'slow':
      return { title: `Waiting for ${provider}`, message: `${provider} is taking longer than usual. You don’t need to pay again.` };
    case 'long':
      return { title: `Still waiting for ${provider}`, message: 'You can close this. The merchant will be told as soon as it clears.' };
    default:
      return { title: 'Confirming your payment', message: 'You don’t need to pay again.' };
  }
}
