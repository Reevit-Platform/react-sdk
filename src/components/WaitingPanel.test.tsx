import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PaymentIntent } from '../types';
import { ReevitCheckout } from './ReevitCheckout';
import { WaitingPanel } from './WaitingPanel';

const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

const q = (selector: string) => document.querySelector(selector);

/** The SDK shares one in-flight request per session secret, so each test needs its own. */
let sessions = 0;
const secret = () => `cs_waiting_${++sessions}`;

const session = {
  id: 'sess',
  client_secret: 'access',
  session_secret: 'cs_waiting',
  payment_intent: {
    id: 'pay_1', org_id: 'org_1', connection_id: 'conn_1', provider: 'paystack', method: 'card', status: 'requires_action',
    client_secret: 'access', amount: 104000, currency: 'GHS', fee_amount: 0, fee_currency: 'GHS', net_amount: 104000,
    branding: { companyName: 'Preshify' },
    available_psps: [{ provider: 'paystack', name: 'Paystack', methods: ['card', 'mobile_money'] }],
  },
};

const intent = {
  id: 'pay_2', clientSecret: 'access', amount: 104000, currency: 'GHS', status: 'pending', recommendedPsp: 'paystack',
  availableMethods: ['card'], availableProviders: [{ provider: 'paystack', name: 'Paystack', methods: ['card'] }],
} as unknown as PaymentIntent;

describe('waiting screens', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete window.PaystackPop;
    document.getElementById('paystack-script')?.remove();
  });

  it.each([undefined, 0])('never shows a zero price while the session loads (amount prop: %s)', async (amount) => {
    let answer: (r: Response) => void = () => {};
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; })));
    render(<ReevitCheckout isOpen sessionSecret={secret()} amount={amount} />);

    await waitFor(() => expect(q('[data-kind="list"]')).toBeTruthy());
    expect(document.body.textContent).not.toContain('0.00');
    expect(q('[data-reevit="amount"]')).toBeNull();
    expect(q('.reevit-brand-ph')).toBeTruthy();
    // The dialog keeps its accessible name while the merchant's is unknown.
    expect(q('[data-reevit="title"]')?.textContent).toBe('Checkout');

    await waitFor(() => expect(fetch).toHaveBeenCalled());
    answer(new Response(JSON.stringify(session), { status: 200 }));
    await waitFor(() => expect(q('[data-reevit="amount"]')?.textContent).toBe('GHS 1,040.00'));
    expect(q('.reevit-ph')).toBeNull();
  });

  it('shows no price when a checkout of unknown amount could not start', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ message: 'expired' }), { status: 410 })));
    const amount = undefined;
    render(<ReevitCheckout isOpen sessionSecret={secret()} amount={amount} />);
    await waitFor(() => expect(q('[data-reevit="failure"]')).toBeTruthy());
    expect(document.body.textContent).not.toContain('0.00');
    expect(q('.reevit-ph')).toBeNull();
  });

  it('keeps the provider window named while its script loads, then hands over to the buyer', async () => {
    const script = document.createElement('script');
    script.id = 'paystack-script';
    document.head.append(script);
    const resumeTransaction = vi.fn();
    window.PaystackPop = class { newTransaction = vi.fn(); resumeTransaction = resumeTransaction; } as never;
    render(<ReevitCheckout isOpen publicKey="pfk_test" initialPaymentIntent={intent} />);
    const row = await screen.findByRole('button', { name: 'Card' });
    fireEvent.click(row);
    await waitFor(() => expect(q('[data-reevit="status"]')?.textContent).toBe('Complete your payment with Paystack'));
    expect(resumeTransaction).toHaveBeenCalled();
    expect(q('.reevit-window img')).toBeTruthy();
  });

  it('says the provider is slow after 8 seconds, but never once its window is open', async () => {
    vi.useFakeTimers();
    const view = render(<WaitingPanel kind="window" provider="Paystack" />);
    expect(q('[data-reevit="status"]')?.textContent).toBe('Opening Paystack');
    await tick(7_999);
    expect(q('[data-slow]')).toBeNull();
    await tick(1);
    expect(q('[data-reevit="status"]')?.textContent).toBe('Paystack is taking longer than usual');
    view.rerender(<WaitingPanel kind="window" provider="Paystack" opened />);
    await tick(60_000);
    expect(q('[data-reevit="status"]')?.textContent).toBe('Complete your payment with Paystack');
    expect(q('[data-slow]')).toBeNull();
  });
});
