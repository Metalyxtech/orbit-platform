// The countries the CRM is made for: money, taxes, phone numbers and words. Pure data and functions.
// A company's market follows the currency it pays in: AED is the UAE, everything else works as India.
// Prices of the CRM itself are in packages.ts.

export type MarketId = 'india' | 'uae';
export interface Market {
  id: MarketId;
  name: string;
  /** Whose phone numbers the free WhatsApp messages go to. */
  people: string;
  numbers: RegExp;
  currency: 'INR' | 'AED';
  symbol: string;
  inr: (n: number) => string;
  /** ₹85.4 L, ₹1.12 Cr; AED 850K, AED 1.25M. */
  short: (n: number) => string;
  count: (n: number) => string;
  /** Tax on a flat and the seller's tax number. */
  tax: string;
  taxId: string;
  taxIdRule: RegExp;
  duty: string;
  dutyHelp: string;
  /** Rates a new company starts with. */
  rates: { gstPct: number; stampPct: number; regPct: number };
  budget: { label: string; hint: string; read: (raw: string) => number | null; write: (lakh: number) => string };
  phone: (raw: string | null | undefined) => string | null;
  units: string[];
  payModes: string[];
  payRef: string;
  place: string;
  landing: string;
  home: string;
  /** Added after the CRM's own prices. */
  priceNote: string;
}

const digits = (raw: string | null | undefined) => {
  const d = (raw ?? '').replace(/\D/g, '');
  return d.startsWith('00') && d.length > 11 ? d.slice(2) : d;
};
const full = (d: string) => (d.length >= 8 && d.length <= 15 ? d : null);
const first = (raw: string) => Number(raw.replace(/,/g, '').match(/\d+(\.\d+)?/)?.[0] ?? 0);
/** Budgets are kept in units of 100,000 in both countries. */
const lakh = (v: number) => (v > 0 && v < 1e6 ? Math.round((v + Number.EPSILON) * 100) / 100 : null);

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const aed = (n: number) => `AED ${n.toLocaleString('en-AE', { maximumFractionDigits: 2 })}`;
const trim = (n: number, places: number) => String(Number(n.toFixed(places)));

export const MARKETS: Record<MarketId, Market> = {
  india: {
    id: 'india', name: 'India', people: 'Indian', numbers: /^91\d{10}$/, currency: 'INR', symbol: '₹',
    inr,
    short: (n) => (n >= 1e7 ? `₹${(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(1)} L` : inr(Math.round(n))),
    count: (n) => n.toLocaleString('en-IN'),
    tax: 'GST', taxId: 'GSTIN', taxIdRule: /^$|^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/,
    duty: 'Stamp duty', dutyHelp: 'Set your state’s rate', rates: { gstPct: 5, stampPct: 8, regPct: 2 },
    budget: {
      label: 'Budget (lakh)', hint: '85 or 1.2 Cr', write: String,
      // "85", "85 L", "1.2 Cr" or "8500000".
      read: (raw) => { const n = first(raw); return lakh(/cr/i.test(raw) ? n * 100 : n >= 100000 ? n / 100000 : n); },
    },
    // "98470 21436" and "+91-98470-21436" are the same buyer.
    phone: (raw) => {
      let d = digits(raw);
      if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
      return d.length === 10 ? `91${d}` : full(d);
    },
    units: ['1BHK', '2BHK', '3BHK', '4BHK', 'Villa', 'Plot', 'Shop', 'Office'],
    payModes: ['Bank transfer', 'UPI', 'Cheque', 'Demand draft', 'Home loan', 'Card', 'Cash'], payRef: 'UTR or cheque number',
    place: 'Kakkanad, Kochi', landing: '/crm', home: 'flat', priceNote: ' + GST',
  },
  uae: {
    id: 'uae', name: 'UAE', people: 'UAE', numbers: /^971\d{8,9}$/, currency: 'AED', symbol: 'AED',
    inr: aed,
    short: (n) => (n >= 1e6 ? `AED ${trim(n / 1e6, 2)}M` : n >= 1e4 ? `AED ${trim(n / 1e3, 0)}K` : aed(Math.round(n))),
    count: (n) => n.toLocaleString('en-AE'),
    tax: 'VAT', taxId: 'TRN', taxIdRule: /^$|^\d{15}$/,
    // The first sale of a new home carries no VAT; Dubai's transfer fee is 4%. The admin can change both.
    duty: 'Land Department fee', dutyHelp: '4% in Dubai. Set your emirate’s rate', rates: { gstPct: 0, stampPct: 4, regPct: 0 },
    budget: {
      label: 'Budget (AED)', hint: '850K or 1.5M', write: (l) => String(Math.round(l * 1e5)),
      // "1.5M", "850K", "850000"; a bare "1.5" means million and "850" means thousand.
      read: (raw) => { const n = first(raw); return lakh((/\d\s*m/i.test(raw) ? n * 1e6 : /\d\s*k/i.test(raw) ? n * 1e3 : n < 100 ? n * 1e6 : n < 10000 ? n * 1e3 : n) / 1e5); },
    },
    // "050 123 4567", "50 123 4567" and "+971 50 123 4567" are the same buyer. Many buyers have Indian numbers.
    phone: (raw) => {
      const d = digits(raw);
      if (/^0\d{8,9}$/.test(d)) return `971${d.slice(1)}`;
      if (/^5\d{8}$/.test(d)) return `971${d}`;
      return /^[6-9]\d{9}$/.test(d) ? `91${d}` : full(d);
    },
    units: ['Studio', '1BR', '2BR', '3BR', '4BR', 'Penthouse', 'Townhouse', 'Villa', 'Plot', 'Shop', 'Office'],
    payModes: ['Bank transfer', 'Cheque', 'Card', 'Mortgage', 'Cash'], payRef: 'Transfer or cheque number',
    place: 'Business Bay, Dubai', landing: '/crm/uae', home: 'unit', priceNote: '',
  },
};
/** The market with listed prices in this currency; null where SteelConnect360 agrees the price. */
export const listMarket = (currency: string | null | undefined): MarketId | null => (currency === 'AED' ? 'uae' : currency === 'INR' ? 'india' : null);
export const marketFor = (currency: string | null | undefined): Market => MARKETS[currency === 'AED' ? 'uae' : 'india'];
