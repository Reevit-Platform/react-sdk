import { resolveAssetSrc } from './index';
import flutterwaveLogo from '../assets/providers/flutterwave.png';
import hubtelLogo from '../assets/providers/hubtel.png';
import monnifyLogo from '../assets/providers/monnify.png';
import mpesaWordmark from '../assets/providers/mpesa-wordmark.png';
import paystackLogo from '../assets/providers/paystack.png';
import stripeLogo from '../assets/providers/stripe.png';

/** Provider marks: a square icon, or a wordmark that already spells the name. */
export const PROVIDER_MARKS: Record<string, { src: string | undefined; kind: 'icon' | 'word' }> = {
  paystack: { src: resolveAssetSrc(paystackLogo), kind: 'icon' },
  hubtel: { src: resolveAssetSrc(hubtelLogo), kind: 'icon' },
  flutterwave: { src: resolveAssetSrc(flutterwaveLogo), kind: 'icon' },
  monnify: { src: resolveAssetSrc(monnifyLogo), kind: 'word' },
  mpesa: { src: resolveAssetSrc(mpesaWordmark), kind: 'word' },
  stripe: { src: resolveAssetSrc(stripeLogo), kind: 'word' },
};

/** The mark to put beside a provider's name; a wordmark would say it twice. */
export function providerIcon(id: string): string | undefined {
  const mark = PROVIDER_MARKS[id];
  return mark?.kind === 'icon' ? mark.src : undefined;
}
