import { describe, expect, it } from 'vitest';

import { confirmingCopy } from './confirming';

describe('confirmingCopy', () => {
  it('names the provider only once it is slow', () => {
    expect(confirmingCopy('checking', 'Paystack').title).toBe('Confirming your payment');
    expect(confirmingCopy('slow', 'Paystack').title).toBe('Waiting for Paystack');
    expect(confirmingCopy('long', 'Hubtel').title).toBe('Still waiting for Hubtel');
  });

  it('always tells the buyer not to pay again, or that they can leave', () => {
    expect(confirmingCopy('checking', 'Paystack').message).toContain('don’t need to pay again');
    expect(confirmingCopy('slow', 'Paystack').message).toContain('don’t need to pay again');
    expect(confirmingCopy('long', 'Paystack').message).toContain('can close this');
  });
});
