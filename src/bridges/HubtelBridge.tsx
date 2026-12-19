/**
 * Hubtel Bridge
 *
 * Opens Hubtel's hosted checkout for a payment the Reevit API has already
 * initiated, and reports the outcome from Reevit's confirm endpoint. Hubtel
 * credentials never reach the browser: the API returns only the checkout URL.
 */

import { useEffect, useRef, useState } from 'react';
import type { PaymentMethod, PaymentResult, PaymentError } from '../types';
import { matchesPaymentConfirmation } from '@reevit/core';
import { createReevitClient } from '../api/client';
import { LoadingState } from '../components/LoadingState';
import { Scope } from '../components/Scope';
import {
  openHubtelCheckoutUrl,
  startHubtelHostedCheckout,
  warnHubtelBasicAuthIgnored,
} from './hubtelHostedCheckout';

interface HubtelBridgeProps {
  paymentId: string;
  publicKey?: string;
  amount: number;
  currency?: string;
  reference?: string;
  apiBaseUrl?: string;
  /** The payment's client secret; authorises the session and status calls. */
  clientSecret?: string;
  preferredMethod?: PaymentMethod;
  onSuccess: (result: PaymentResult) => void;
  onError: (error: PaymentError) => void;
  onClose: () => void;
  autoStart?: boolean;
  /** @deprecated Ignored. Hubtel's hosted checkout already knows the merchant. */
  merchantAccount?: string | number;
  /** @deprecated Ignored. Collected on Hubtel's hosted checkout. */
  email?: string;
  /** @deprecated Ignored. Collected on Hubtel's hosted checkout. */
  phone?: string;
  /** @deprecated Ignored. Set when the payment is created. */
  description?: string;
  /** @deprecated Ignored. The Reevit API registers Hubtel's callback. */
  callbackUrl?: string;
  /** @deprecated Ignored. The session is always fetched for `paymentId`. */
  hubtelSessionToken?: string;
  /**
   * @deprecated Ignored, and never send it: it is the merchant's Hubtel API
   * login (base64 client_id:client_secret). Hubtel checkout no longer needs it.
   */
  basicAuth?: string;
}

type BridgeStage = 'idle' | 'connecting' | 'open';

export function HubtelBridge({
  paymentId,
  publicKey,
  amount,
  currency,
  reference,
  apiBaseUrl,
  clientSecret,
  preferredMethod,
  onSuccess,
  onError,
  onClose,
  autoStart = true,
  basicAuth,
}: HubtelBridgeProps) {
  const [stage, setStage] = useState<BridgeStage>(autoStart ? 'connecting' : 'idle');
  const [started, setStarted] = useState(autoStart);

  // Callbacks change identity on most parent renders; read them through a ref
  // so a re-render never restarts an open checkout.
  const latest = useRef({ amount, currency, reference, preferredMethod, onSuccess, onError, onClose });
  latest.current = { amount, currency, reference, preferredMethod, onSuccess, onError, onClose };

  useEffect(() => {
    if (basicAuth) {
      warnHubtelBasicAuthIgnored();
    }
  }, [basicAuth]);

  useEffect(() => {
    if (!started) {
      return;
    }

    let cancelled = false;
    const client = createReevitClient({ publicKey, baseUrl: apiBaseUrl });
    setStage('connecting');

    const handle = startHubtelHostedCheckout({
      clientSecret,
      createSession: () => client.createHubtelSession(paymentId, clientSecret),
      checkStatus: async () => {
        const { data, error } = clientSecret
          ? await client.confirmPaymentIntent(paymentId, clientSecret)
          : await client.confirmPayment(paymentId);
        const matches = matchesPaymentConfirmation({ id: paymentId, amount, currency: currency || 'GHS' }, data);
        return { status: matches ? data?.status : undefined, error };
      },
      onOpen: () => {
        if (!cancelled) setStage('open');
      },
      onSuccess: ({ status, checkoutId }) => {
        const current = latest.current;
        current.onSuccess({
          paymentId,
          reference: current.reference || paymentId,
          amount: current.amount,
          currency: current.currency || 'GHS',
          paymentMethod: current.preferredMethod || 'mobile_money',
          psp: 'hubtel',
          pspReference: checkoutId || paymentId,
          status: 'success',
          metadata: {
            hubtel_checkout_id: checkoutId,
            backend_status: status,
          },
        });
      },
      onError: (error) => latest.current.onError(error),
      onClose: () => latest.current.onClose(),
    });

    return () => {
      cancelled = true;
      handle.cancel();
    };
  }, [started, paymentId, clientSecret, publicKey, apiBaseUrl, amount, currency]);

  if (stage === 'idle') {
    return (
      <Scope>
        <div className="reevit-result" data-reevit="bridge-idle">
          <p className="reevit-text" style={{ marginTop: 0 }}>You’ll finish the payment on Hubtel’s secure checkout.</p>
          <button type="button" className="reevit-cta" data-reevit="cta" data-first="" onClick={() => setStarted(true)}>
            Continue to Hubtel
          </button>
        </div>
      </Scope>
    );
  }

  if (stage === 'open') {
    return <LoadingState variant="line" title="Complete your payment with Hubtel" />;
  }

  return <LoadingState variant="line" title="Opening Hubtel…" />;
}

/**
 * Opens Hubtel's hosted checkout.
 *
 * Pass `paymentId` and `clientSecret` (with `publicKey`/`apiBaseUrl` as
 * needed) to have the SDK fetch the checkout URL and report the outcome
 * through `onSuccess`/`onError`. With only `checkoutUrl`, the page is shown and
 * `onClose` fires when it is dismissed; confirm the payment server-side.
 */
export function openHubtelPopup(config: {
  /** Reevit payment id; enables session fetch and outcome tracking. */
  paymentId?: string;
  /** The payment's client secret. */
  clientSecret?: string;
  publicKey?: string;
  apiBaseUrl?: string;
  /** A Hubtel hosted checkout URL you already hold. */
  checkoutUrl?: string;
  onSuccess?: (data: Record<string, unknown>) => void;
  onError?: (data: Record<string, unknown>) => void;
  onClose?: () => void;
  /** @deprecated Ignored. */
  merchantAccount?: string | number;
  /** @deprecated Ignored. */
  description?: string;
  /** Expected payment amount in minor units. */
  amount?: number;
  currency?: string;
  /** @deprecated Ignored. */
  clientReference?: string;
  /** @deprecated Ignored. */
  callbackUrl?: string;
  /** @deprecated Ignored. */
  customerPhoneNumber?: string;
  /** @deprecated Ignored, and never send it: it is the merchant's Hubtel API login. */
  basicAuth?: string;
  /** @deprecated Ignored. */
  preferredMethod?: PaymentMethod;
}): void {
  if (config.basicAuth) {
    warnHubtelBasicAuthIgnored();
  }

  if (config.paymentId) {
    const paymentId = config.paymentId;
    const amount = config.amount;
    if (amount === undefined || !Number.isSafeInteger(amount) || amount <= 0) {
      const error = { code: 'INVALID_AMOUNT', message: 'Supply the expected payment amount in minor units.', recoverable: false };
      if (config.onError) config.onError(error);
      else config.onClose?.();
      return;
    }
    const client = createReevitClient({ publicKey: config.publicKey, baseUrl: config.apiBaseUrl });
    startHubtelHostedCheckout({
      clientSecret: config.clientSecret,
      createSession: async () => {
        if (config.checkoutUrl) {
          return { data: { checkoutUrl: config.checkoutUrl } };
        }
        return client.createHubtelSession(paymentId, config.clientSecret);
      },
      checkStatus: async () => {
        const { data, error } = config.clientSecret
          ? await client.confirmPaymentIntent(paymentId, config.clientSecret)
          : await client.confirmPayment(paymentId);
        const matches = matchesPaymentConfirmation({ id: paymentId, amount, currency: config.currency ?? 'GHS' }, data);
        return { status: matches && typeof data?.status === 'string' ? data.status : undefined, error };
      },
      onSuccess: ({ status, checkoutId }) =>
        config.onSuccess?.({ paymentId, status, checkoutId, psp: 'hubtel' }),
      onError: (error) => config.onError?.({ ...error }),
      onClose: () => config.onClose?.(),
    });
    return;
  }

  if (config.checkoutUrl) {
    openHubtelCheckoutUrl(config.checkoutUrl, config.onClose);
    return;
  }

  config.onError?.({
    code: 'HUBTEL_CHECKOUT_URL_REQUIRED',
    message: 'openHubtelPopup needs a paymentId (and clientSecret) or a Hubtel checkoutUrl.',
    recoverable: false,
  });
}
