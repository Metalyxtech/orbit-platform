// Subscription invoices: the tax rules and the invoice document, pure so the app (invoice page),
// the notifier (invoice email) and tests all use the same numbers.
//
// Tax, as agreed with Metalyx Technologies:
//  - Indian clients (billed in rupees): 18% GST on top of the plan price, charged through Razorpay.
//    Same state as the seller: CGST 9% + SGST 9%. Another state (or state not given): IGST 18%.
//  - Foreign clients (US dollars, pounds, dirhams): no GST. Export of services under LUT, without payment
//    of IGST; the invoice says so with the LUT reference.

export const GST_RATE = 0.18;

export type InvoiceCurrency = 'INR' | 'USD' | 'GBP' | 'AED';

/** The tax rate charged on top of the price, by billing currency. */
export const taxRateFor = (currency: string) => (currency === 'INR' ? GST_RATE : 0);

/** To the paisa / penny / cent, so the price plus GST is charged exactly and the invoice adds up to the price. */
const round = (v: number, _currency: string) => Math.round(v * 100) / 100;

/** A price with the tax on top, as charged through Razorpay. */
export const withTax = (amount: number, currency: string) => round(amount * (1 + taxRateFor(currency)), currency);

/** Indian states and union territories with their GST state codes (first two digits of a GSTIN). */
export const GST_STATES: { code: string; name: string }[] = [
  ['01', 'Jammu and Kashmir'], ['02', 'Himachal Pradesh'], ['03', 'Punjab'], ['04', 'Chandigarh'], ['05', 'Uttarakhand'],
  ['06', 'Haryana'], ['07', 'Delhi'], ['08', 'Rajasthan'], ['09', 'Uttar Pradesh'], ['10', 'Bihar'], ['11', 'Sikkim'],
  ['12', 'Arunachal Pradesh'], ['13', 'Nagaland'], ['14', 'Manipur'], ['15', 'Mizoram'], ['16', 'Tripura'], ['17', 'Meghalaya'],
  ['18', 'Assam'], ['19', 'West Bengal'], ['20', 'Jharkhand'], ['21', 'Odisha'], ['22', 'Chhattisgarh'], ['23', 'Madhya Pradesh'],
  ['24', 'Gujarat'], ['26', 'Dadra and Nagar Haveli and Daman and Diu'], ['27', 'Maharashtra'], ['29', 'Karnataka'], ['30', 'Goa'],
  ['31', 'Lakshadweep'], ['32', 'Kerala'], ['33', 'Tamil Nadu'], ['34', 'Puducherry'], ['35', 'Andaman and Nicobar Islands'],
  ['36', 'Telangana'], ['37', 'Andhra Pradesh'], ['38', 'Ladakh'],
].map(([code, name]) => ({ code, name }));
export const stateName = (code: string | null | undefined) => GST_STATES.find((s) => s.code === code)?.name ?? null;

/** A GSTIN: 2-digit state code, PAN, entity number, Z, check character. */
export const GSTIN_RE = /^[0-3][0-9][A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
/** The state code a GSTIN belongs to. */
export const gstinState = (gstin: string | null | undefined) => (gstin && GSTIN_RE.test(gstin) ? gstin.slice(0, 2) : null);

/** Indian financial year (April to March) of a date, as "26-27". */
export function financialYear(d: Date) {
  const y = d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return `${String(y % 100).padStart(2, '0')}-${String((y + 1) % 100).padStart(2, '0')}`;
}

/** Invoice number: prefix / financial year / running number, at most 16 characters as GST requires. */
export const invoiceNumber = (prefix: string, fy: string, seq: number) => `${prefix}/${fy}/${String(seq).padStart(5, '0')}`.slice(0, 16);

export interface InvoiceParty {
  name: string;
  address?: string | null;
  /** GST state code (India) */
  stateCode?: string | null;
  country?: string | null;
  gstin?: string | null;
  pan?: string | null;
  email?: string | null;
  phone?: string | null;
  website?: string | null;
}

export interface InvoiceLine {
  description: string;
  detail?: string;
  /** Before tax. */
  amount: number;
}

export interface InvoiceTax {
  label: string;
  rate: number;
  amount: number;
}

export interface InvoiceDoc {
  number: string;
  issuedAt: string;
  currency: InvoiceCurrency;
  seller: InvoiceParty & { lutArn?: string | null; sac?: string | null };
  buyer: InvoiceParty;
  lines: InvoiceLine[];
  taxable: number;
  taxes: InvoiceTax[];
  total: number;
  /** "Rupees Three Thousand Five Hundred Forty Only" */
  inWords: string;
  /** Place of supply (India), or the customer's country. */
  placeOfSupply: string;
  /** Export under LUT (foreign clients). */
  export: boolean;
  payment: { method: string; reference: string; paidAt: string; period?: string | null };
  notes: string[];
}

/**
 * The taxes inside an amount that was charged with tax on top: rupees split into the taxable value
 * and GST (CGST + SGST within the seller's state, IGST otherwise); other currencies carry no tax.
 */
export function splitPaid(paid: number, currency: string, sellerState: string | null | undefined, buyerState: string | null | undefined) {
  const rate = taxRateFor(currency);
  if (!rate) return { taxable: round(paid, currency), taxes: [] as InvoiceTax[], total: round(paid, currency) };
  const total = round(paid, currency);
  const taxable = Math.round((total / (1 + rate)) * 100) / 100;
  const tax = Math.round((total - taxable) * 100) / 100;
  const intra = !!sellerState && !!buyerState && sellerState === buyerState;
  const taxes: InvoiceTax[] = intra
    ? [
        { label: 'CGST', rate: rate / 2, amount: Math.round((tax / 2) * 100) / 100 },
        { label: 'SGST', rate: rate / 2, amount: Math.round((tax - Math.round((tax / 2) * 100) / 100) * 100) / 100 },
      ]
    : [{ label: 'IGST', rate, amount: tax }];
  return { taxable, taxes, total };
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const upTo99 = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const upTo999 = (n: number) => [n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred` : '', upTo99(n % 100)].filter(Boolean).join(' ');

/** Whole number in words: Indian grouping (lakh, crore) for rupees, thousands and millions otherwise. */
function words(n: number, indian: boolean): string {
  if (n === 0) return 'Zero';
  const parts: string[] = [];
  if (indian) {
    const crore = Math.floor(n / 1e7);
    const lakh = Math.floor((n % 1e7) / 1e5);
    const thousand = Math.floor((n % 1e5) / 1e3);
    if (crore) parts.push(`${words(crore, true)} Crore`);
    if (lakh) parts.push(`${upTo99(lakh)} Lakh`);
    if (thousand) parts.push(`${upTo99(thousand)} Thousand`);
    if (n % 1e3) parts.push(upTo999(n % 1e3));
  } else {
    for (const [size, name] of [[1e9, 'Billion'], [1e6, 'Million'], [1e3, 'Thousand']] as const) {
      if (n >= size) {
        parts.push(`${words(Math.floor(n / size), false)} ${name}`);
        n %= size;
      }
    }
    if (n) parts.push(upTo999(n));
  }
  return parts.join(' ');
}

/** The total in words, as printed on Indian invoices. */
export function amountInWords(amount: number, currency: string) {
  const whole = Math.floor(amount + 1e-9);
  const cents = Math.round((amount - whole) * 100);
  const [unit, sub] = currency === 'INR' ? ['Rupees', 'Paise'] : currency === 'GBP' ? ['Pounds', 'Pence'] : currency === 'AED' ? ['Dirhams', 'Fils'] : ['US Dollars', 'Cents'];
  return `${unit} ${words(whole, currency === 'INR')}${cents ? ` and ${upTo99(cents)} ${sub}` : ''} Only`;
}

/** Money as printed on the invoice. */
export const invoiceMoney = (v: number, currency: string) =>
  new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : currency === 'GBP' ? 'en-GB' : 'en-US', { style: 'currency', currency, minimumFractionDigits: 2 }).format(v);
