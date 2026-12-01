import { describe, expect, it } from 'vitest';
import { amountInWords, financialYear, gstinState, invoiceNumber, splitPaid, taxRateFor, withTax } from '../src/invoice';

describe('subscription tax', () => {
  it('adds 18% GST for Indian clients only', () => {
    expect(taxRateFor('INR')).toBe(0.18);
    expect(taxRateFor('USD')).toBe(0);
    expect(taxRateFor('GBP')).toBe(0);
    expect(withTax(3000, 'INR')).toBe(3540);
    expect(withTax(9.9, 'USD')).toBe(9.9);
    // Charged to the paisa, so the invoice shows the plan price exactly.
    expect(withTax(6205, 'INR')).toBe(7321.9);
    expect(splitPaid(7321.9, 'INR', '32', '27')).toEqual({ taxable: 6205, taxes: [{ label: 'IGST', rate: 0.18, amount: 1116.9 }], total: 7321.9 });
  });

  it('splits what was paid into CGST + SGST within the state, IGST otherwise', () => {
    const intra = splitPaid(3540, 'INR', '32', '32');
    expect(intra.taxable).toBe(3000);
    expect(intra.taxes).toEqual([
      { label: 'CGST', rate: 0.09, amount: 270 },
      { label: 'SGST', rate: 0.09, amount: 270 },
    ]);
    const inter = splitPaid(3540, 'INR', '32', '27');
    expect(inter.taxes).toEqual([{ label: 'IGST', rate: 0.18, amount: 540 }]);
    // State unknown: IGST.
    expect(splitPaid(3540, 'INR', '32', null).taxes[0].label).toBe('IGST');
    // Taxes always add back up to the total paid.
    const odd = splitPaid(3539, 'INR', '32', '32');
    expect(Math.round((odd.taxable + odd.taxes.reduce((s, t) => s + t.amount, 0)) * 100) / 100).toBe(3539);
  });

  it('charges no tax on exports (foreign clients, under LUT)', () => {
    expect(splitPaid(99, 'USD', '32', null)).toEqual({ taxable: 99, taxes: [], total: 99 });
  });
});

describe('invoice numbers and words', () => {
  it('numbers invoices per Indian financial year, within 16 characters', () => {
    expect(financialYear(new Date('2026-11-29T00:00:00Z'))).toBe('26-27');
    expect(financialYear(new Date('2027-03-31T00:00:00Z'))).toBe('26-27');
    expect(financialYear(new Date('2027-04-01T00:00:00Z'))).toBe('27-28');
    expect(invoiceNumber('MX', '26-27', 7)).toBe('MX/26-27/00007');
    expect(invoiceNumber('MX', '26-27', 7).length).toBeLessThanOrEqual(16);
  });

  it('reads a GSTIN state code', () => {
    expect(gstinState('32ABCDE1234F1Z5')).toBe('32');
    expect(gstinState('not a gstin')).toBeNull();
  });

  it('writes the total in words (lakh and crore for rupees)', () => {
    expect(amountInWords(3540, 'INR')).toBe('Rupees Three Thousand Five Hundred Forty Only');
    expect(amountInWords(125000, 'INR')).toBe('Rupees One Lakh Twenty Five Thousand Only');
    expect(amountInWords(10.5, 'USD')).toBe('US Dollars Ten and Fifty Cents Only');
    expect(amountInWords(1250000, 'GBP')).toBe('Pounds One Million Two Hundred Fifty Thousand Only');
  });
});
