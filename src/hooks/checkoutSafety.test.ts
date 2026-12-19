import { openHubtelPopup } from '../bridges/HubtelBridge';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useReevit } from './useReevit';
import type { PaymentIntent, PaymentResult } from '../types';

const intent: PaymentIntent = {
  id: 'pay_A', clientSecret: 'cs_A', amount: 5000, currency: 'GHS', status: 'pending',
  availableMethods: ['card'], recommendedPsp: 'hubtel',
};
const paid = { id: intent.id, amount: 5000, currency: 'GHS', status: 'succeeded' };
const response = (value: unknown) => new Response(JSON.stringify(value), { status: 200 });

function checkout(onSuccess = vi.fn()) {
  const onError = vi.fn();
  const hook = renderHook(({ id }) => useReevit({
    config: { publicKey: 'pfk_test', initialPaymentIntent: { ...intent, id } },
    onSuccess, onError,
  }), { initialProps: { id: intent.id } });
  return { ...hook, onSuccess, onError };
}

function deferredConfirmation() {
  let release!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { release = resolve; });
  const fetch = vi.fn(async (url: string) => url.includes('/cancel') ? response({}) : pending);
  vi.stubGlobal('fetch', fetch);
  return { fetch, release: () => release(response(paid)) };
}

describe('checkout safety', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([{ ...paid, id: 'other' }, { ...paid, amount: 1 }, { ...paid, currency: 'USD' }, { status: 'succeeded' }])(
    'keeps missing or mismatched confirmation data unconfirmed (%j)', async (data) => {
      vi.useFakeTimers();
      vi.stubGlobal('fetch', vi.fn(async () => response(data)));
      const { result, onSuccess, onError } = checkout();
      await act(async () => {
        const pending = result.current.processPayment({});
        await vi.advanceTimersByTimeAsync(130_000);
        await pending;
      });
      expect(result.current.confirmation).toBe('unconfirmed');
      expect(onSuccess).not.toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();
    },
  );

  it('ignores a late result from a replaced payment', async () => {
    const { release } = deferredConfirmation();
    const { result, rerender, onSuccess } = checkout();
    let pending!: Promise<void>;
    await act(async () => { pending = result.current.processPayment({}); });
    rerender({ id: 'pay_B' });
    await act(async () => { release(); await pending; });
    expect(result.current.paymentIntent?.id).toBe('pay_B');
    expect(result.current.status).toBe('ready');
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it.each(['close', 'reset'] as const)('never cancels during the first confirmation on %s', async (action) => {
    const { fetch, release } = deferredConfirmation();
    const { result, onSuccess } = checkout();
    let pending!: Promise<void>;
    await act(async () => { pending = result.current.processPayment({}); });
    await act(async () => { await result.current[action](); release(); await pending; });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('confirms public completion, delivers once and isolates merchant exceptions', async () => {
    const fetch = vi.fn(async () => response(paid));
    vi.stubGlobal('fetch', fetch);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result, onSuccess, onError } = checkout(vi.fn(() => { throw new Error('merchant'); }));
    expect(result.current).not.toHaveProperty('completeVerifiedPayment');
    await act(async () => {
      await result.current.completePayment({ paymentId: 'pay_B', status: 'success' } as PaymentResult);
      expect(fetch).not.toHaveBeenCalled();
      const valid: PaymentResult = {
        paymentId: intent.id, status: 'success', amount: intent.amount, currency: intent.currency,
        paymentMethod: 'card', reference: 'order', psp: 'hubtel', pspReference: 'txn',
      };
      await result.current.completePayment({ ...valid, amount: 1 });
      expect(fetch).not.toHaveBeenCalled();
      await result.current.completePayment(valid);
      expect(onSuccess).toHaveBeenCalledTimes(1);
      await result.current.processPayment({});
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    expect(result.current.status).toBe('success');
  });

  it('uses a new payment for a second identical purchase in this tab', async () => {
    let creates = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('confirm-intent')) return response({ ...paid, id: 'pay_' + creates });
      return response({ ...paid, id: 'pay_' + ++creates, status: 'requires_action', client_secret: 'cs', provider: 'hubtel' });
    }));
    const success = vi.fn();
    for (let i = 0; i < 2; i++) {
      const hook = renderHook(() => useReevit({
        config: { publicKey: 'pfk_test', amount: 5000, currency: 'GHS', paymentMethods: ['card'] },
        onSuccess: success,
      }));
      await act(async () => { await hook.result.current.initialize('card'); });
      await act(async () => { await hook.result.current.processPayment({}); });
      hook.unmount();
    }
    expect(success.mock.calls.map(([r]) => r.paymentId)).toEqual(['pay_1', 'pay_2']);
  });

  it('ignores late provider callbacks while cancellation is pending', async () => {
    let release!: (res: Response) => void;
    const fetch = vi.fn((url: string) => url.includes('/cancel')
      ? new Promise<Response>(resolve => { release = resolve; }) : response(paid));
    vi.stubGlobal('fetch', fetch);
    const { result, onSuccess, onError } = checkout();
    const previous = result.current;
    await act(async () => {
      const closing = previous.close();
      await previous.processPayment({});
      previous.handlePspError({ code: 'late', message: 'late', recoverable: true });
      release(response({}));
      await closing;
    });
    expect(result.current.status).toBe('closed');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('requires the expected amount before opening a tracked Hubtel payment', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const onSuccess = vi.fn();
    const onError = vi.fn();
    await openHubtelPopup({ paymentId: intent.id, onSuccess, onError, onClose: vi.fn() });
    expect(fetch).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'INVALID_AMOUNT' }));
  });
});
