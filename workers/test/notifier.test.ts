import { describe, expect, it } from 'vitest';
import { guardRecipients } from '../notifier';
import { renderContent } from '../notifier/templates';

describe('sandbox email guard', () => {
  it('passes everyone for pilot and live companies', () => {
    expect(guardRecipients(['a@x.com', 'b@y.com'], 'live', '')).toEqual(['a@x.com', 'b@y.com']);
  });
  it('only allows listed testers for sandbox companies', () => {
    expect(guardRecipients(['a@x.com', 'b@y.com', 'C@Test.com'], 'sandbox', 'b@y.com, *@test.com')).toEqual(['b@y.com', 'C@Test.com']);
  });
  it('never emails workers without a login', () => {
    expect(guardRecipients(['a@x.com', 'worker-1@no-login.invalid'], 'live', '')).toEqual(['a@x.com']);
  });
  it('blocks all sandbox mail with an empty allowlist', () => {
    expect(guardRecipients(['a@x.com'], 'sandbox', '')).toEqual([]);
  });
});

describe('templates', () => {
  it('builds a subject for every template', () => {
    expect(renderContent('task_created', { employeeName: 'Joseph Thomas', week: 44, totalHours: 59, overtimeHours: 11 }).subject).toBe(
      'Timesheet to approve: Joseph Thomas, week 44',
    );
  });
});

describe('invoice email', () => {
  it('names the invoice, the seller and the amount paid in the subject', () => {
    const invoice = {
      number: 'MX/26-27/00001',
      issuedAt: '2026-11-29T10:00:00Z',
      currency: 'INR',
      seller: { name: 'Metalyx Technologies', gstin: '32ABCDE1234F1Z5', sac: '998314' },
      buyer: { name: 'Hekur Contractors' },
      lines: [{ description: 'SteelConnect360 HR + Timesheet: 20 user seats', amount: 3000 }],
      taxable: 3000,
      taxes: [{ label: 'IGST', rate: 0.18, amount: 540 }],
      total: 3540,
      inWords: 'Rupees Three Thousand Five Hundred Forty Only',
      placeOfSupply: 'Maharashtra (27)',
      export: false,
      payment: { method: 'Razorpay', reference: 'pay_1', paidAt: '2026-11-29T10:00:00Z' },
      notes: [],
    };
    const c = renderContent('invoice', { invoice, company: 'Hekur Contractors' });
    expect(c.subject).toBe('Invoice MX/26-27/00001 from Metalyx Technologies: ₹3,540.00 paid');
    expect(c.cta).toBe('View and download invoice');
  });
});
