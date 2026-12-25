/** What the confirming panel says, by how long the buyer has waited. */
export type ConfirmingPhase = 'checking' | 'slow' | 'long';

/** When each later phase begins, in ms after the panel appears. */
export const CONFIRMING_PHASES: ReadonlyArray<readonly [ConfirmingPhase, number]> = [
  ['slow', 8_000],
  ['long', 45_000],
];

/** Widths of the placeholder receipt lines, in px. */
export const SHIMMER_ROWS: ReadonlyArray<readonly [number, number]> = [[62, 118], [48, 84], [74, 136]];

/** What is being confirmed: a provider's payment, a bank transfer, or a charge Reevit is making. */
export type ConfirmingKind = 'payment' | 'transfer' | 'charge';

export function confirmingCopy(phase: ConfirmingPhase, provider: string, kind: ConfirmingKind = 'payment'): { title: string; message: string } {
  if (kind === 'charge') return { title: 'Processing payment', message: 'Please don’t close this window.' };
  if (kind === 'transfer') {
    return phase === 'checking'
      ? { title: 'Confirming your transfer', message: 'You don’t need to send it again.' }
      : { title: 'Waiting for the bank', message: 'It can take a few minutes. You don’t need to send it again.' };
  }
  switch (phase) {
    case 'slow':
      return { title: `Waiting for ${provider}`, message: `${provider} is taking longer than usual. You don’t need to pay again.` };
    case 'long':
      return { title: `Still waiting for ${provider}`, message: 'You can close this. The merchant will be told as soon as it clears.' };
    default:
      return { title: 'Confirming your payment', message: 'You don’t need to pay again.' };
  }
}
