// CRM: roles, stages and the sums (cost sheet, payment stages, distance). Pure data and functions,
// safe to import from client components.

export const PRODUCT = 'EstateDesk CRM';

export type CrmRole = 'exec' | 'manager' | 'accounts' | 'hr' | 'admin';
export const CRM_ROLES: { id: CrmRole; label: string; detail: string }[] = [
  { id: 'exec', label: 'Sales executive', detail: 'Works only their own leads: calls, WhatsApp, site visits, holds and cost sheets' },
  { id: 'manager', label: 'Sales manager', detail: 'Sees every lead, assigns them, approves discounts and confirms bookings' },
  { id: 'accounts', label: 'Accounts', detail: 'Bookings, stage invoices and payments received' },
  { id: 'hr', label: 'HR', detail: 'Team check-ins only; no customer data' },
  { id: 'admin', label: 'CRM admin', detail: 'Everything, plus projects, connections and settings' },
];
export const isBoss = (r: CrmRole) => r === 'manager' || r === 'admin';
export const canBill = (r: CrmRole) => r === 'accounts' || r === 'admin';

export type Stage = 'new' | 'contacted' | 'visit' | 'negotiation' | 'booked' | 'lost';
type Tone = 'grey' | 'steel' | 'ok' | 'warn' | 'bad' | 'hivis';
export const STAGES: { id: Stage; label: string; tone: Tone }[] = [
  { id: 'new', label: 'New', tone: 'hivis' },
  { id: 'contacted', label: 'Contacted', tone: 'steel' },
  { id: 'visit', label: 'Site visit', tone: 'warn' },
  { id: 'negotiation', label: 'Negotiation', tone: 'steel' },
  { id: 'booked', label: 'Booked', tone: 'ok' },
  { id: 'lost', label: 'Lost', tone: 'grey' },
];
export const OPEN_STAGES: Stage[] = ['new', 'contacted', 'visit', 'negotiation'];
export const stageOf = (s: string) => STAGES.find((x) => x.id === s) ?? STAGES[0];

export const SOURCES = ['99acres', 'Magicbricks', 'Housing.com', 'NoBroker', 'Square Yards', 'PropTiger', 'CommonFloor', 'Facebook', 'Instagram', 'Google Ads', 'WhatsApp', 'Website', 'Phone', 'Walk-in', 'Referral', 'Channel partner', 'Other'];
/** The source as we list it, whatever a lead source calls itself ("99 Acres", "fb"). */
export function sourceName(raw: string | null | undefined) {
  const s = (raw ?? '').trim();
  const k = s.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!k) return 'Other';
  if (k === 'fb' || k.startsWith('facebook') || k === 'meta') return 'Facebook';
  if (k === 'ig' || k.startsWith('instagram')) return 'Instagram';
  if (k.startsWith('google')) return 'Google Ads';
  if (k.startsWith('housing')) return 'Housing.com';
  return SOURCES.find((x) => x.toLowerCase().replace(/[^a-z0-9]/g, '') === k) ?? s.slice(0, 40);
}
export const LOST_REASONS = ['Price too high', 'Bought elsewhere', 'Location', 'Loan not approved', 'Not reachable', 'Only enquiring', 'Other'];
export const INTEREST = [
  { value: 'hot', label: 'Hot' },
  { value: 'warm', label: 'Warm' },
  { value: 'cold', label: 'Cold' },
] as const;
export const TASK_KINDS = [
  { value: 'call', label: 'Call' },
  { value: 'visit', label: 'Site visit' },
  { value: 'meeting', label: 'Meeting' },
  { value: 'task', label: 'To-do' },
] as const;
export const UNIT_TYPES = ['1BHK', '2BHK', '3BHK', '4BHK', 'Villa', 'Plot', 'Shop', 'Office'];
export const PAY_MODES = ['Bank transfer', 'UPI', 'Cheque', 'Demand draft', 'Home loan', 'Card', 'Cash'];

export type UnitStatus = 'available' | 'held' | 'booked' | 'blocked';
export const UNIT_LABEL: Record<UnitStatus, string> = { available: 'Available', held: 'On hold', booked: 'Booked', blocked: 'Not for sale' };
/** A hold that has run out counts as available again; nobody has to release it. */
export const unitStatus = (u: { status: UnitStatus; holdUntil: Date | string | null }, now = Date.now()): UnitStatus =>
  u.status === 'held' && u.holdUntil && new Date(u.holdUntil).getTime() <= now ? 'available' : u.status;

/** Usual construction-linked plan; each project can change it. */
export const DEFAULT_PLAN = [
  { name: 'Booking amount', pct: 10 },
  { name: 'On agreement', pct: 10 },
  { name: 'Foundation complete', pct: 15 },
  { name: 'Structure half complete', pct: 20 },
  { name: 'Structure complete', pct: 20 },
  { name: 'Brickwork and plaster', pct: 10 },
  { name: 'Finishing work', pct: 10 },
  { name: 'Handover', pct: 5 },
];

export interface PriceProject { rate: number; floorRise: number; parkingPrice: number; amenitiesPrice: number }
export interface PriceUnit { area: number; floor: number; price: number | null }
export interface TaxRates { gstPct: number; stampPct: number; regPct: number }

const paise = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** List price before parking and taxes: the unit's own price, or area x (rate + floor rise). */
export function listPrice(u: PriceUnit, p: PriceProject) {
  return Math.round(u.price ?? u.area * (p.rate + p.floorRise * Math.max(0, u.floor - 1)));
}

/** Full cost to the buyer. The discount is on the list price only, never on parking or amenities. */
export function costSheet(u: PriceUnit, p: PriceProject, t: TaxRates, o: { parking: number; discountPct: number }) {
  const list = listPrice(u, p);
  const parking = Math.round(o.parking * p.parkingPrice);
  const amenities = Math.round(p.amenitiesPrice);
  const discount = Math.round((list * o.discountPct) / 100);
  const agreement = list - discount + parking + amenities;
  const gst = Math.round((agreement * t.gstPct) / 100);
  const stamp = Math.round((agreement * t.stampPct) / 100);
  const registration = Math.round((agreement * t.regPct) / 100);
  return { list, discount, parking, amenities, agreement, gst, stamp, registration, total: agreement + gst + stamp + registration };
}
export type CostSheet = ReturnType<typeof costSheet>;

/** Monthly instalment of a home loan. */
export function emi(principal: number, yearlyRate: number, years: number) {
  const n = Math.round(years * 12);
  if (principal <= 0 || n <= 0) return 0;
  const i = yearlyRate / 1200;
  if (i === 0) return Math.round(principal / n);
  const f = Math.pow(1 + i, n);
  return Math.round((principal * i * f) / (f - 1));
}

/** Splits the agreement value and its GST over the payment stages; the last stage takes the rounding. */
export function splitPlan(plan: { name: string; pct: number }[], agreement: number, gst: number) {
  let a = agreement;
  let g = gst;
  return plan.map((s, i) => {
    const last = i === plan.length - 1;
    const taxable = last ? paise(a) : Math.round((agreement * s.pct) / 100);
    const tax = last ? paise(g) : Math.round((gst * s.pct) / 100);
    a -= taxable;
    g -= tax;
    return { ...s, position: i, taxable, gst: tax };
  });
}
export const planTotal = (plan: { pct: number }[]) => paise(plan.reduce((n, s) => n + (Number(s.pct) || 0), 0));

/** Digits with country code ("98470 21436" and "+91-98470-21436" are the same buyer); null when it is not a phone number. */
export function normalizePhone(raw: string | null | undefined): string | null {
  let d = (raw ?? '').replace(/\D/g, '');
  if (d.startsWith('00') && d.length > 11) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) return `91${d}`;
  return d.length >= 8 && d.length <= 15 ? d : null;
}
export const waLink = (phoneNorm: string, text = '') => `https://wa.me/${phoneNorm}${text ? `?text=${encodeURIComponent(text)}` : ''}`;

export const PLACEHOLDERS = ['name', 'project', 'owner', 'company'] as const;
export type Fill = Record<(typeof PLACEHOLDERS)[number], string>;
export const fillTemplate = (body: string, v: Fill) => body.replace(/\{(name|project|owner|company)\}/g, (_m, k: keyof Fill) => v[k] || '');
/** Values in the order the template uses them: an approved WhatsApp template takes them as {{1}}, {{2}}... */
export const templateParams = (body: string, v: Fill) => [...body.matchAll(/\{(name|project|owner|company)\}/g)].map((m) => v[m[1] as keyof Fill] || '-');

export const DEFAULT_TEMPLATES = [
  { name: 'First reply', body: 'Hi {name}, thank you for your interest in {project}. I am {owner} from {company}. When is a good time to call you?' },
  { name: 'Site visit invite', body: 'Hi {name}, would you like to visit {project} this weekend? Tell me a time that suits you and I will arrange it. {owner}, {company}' },
  { name: 'After the visit', body: 'Hi {name}, thank you for visiting {project}. Do you have any questions about the price or payment plan? {owner}, {company}' },
];

/** Metres between two points on the map. */
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return Math.round(2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h))));
}
/**
 * Where a check-in happened. The phone's own error margin (up to 150 m) is given to the person, so a
 * weak signal inside the office is not marked as away.
 */
export function placeOf(at: { lat: number; lng: number; accuracy: number } | null, sites: { name: string; lat: number; lng: number; radiusM: number }[]) {
  if (!at || !sites.length) return { place: 'unknown' as const, siteName: null, distance: null };
  const near = sites.map((s) => ({ s, d: distanceM(at, s) })).sort((x, y) => x.d - x.s.radiusM - (y.d - y.s.radiusM))[0];
  return { place: near.d <= near.s.radiusM + Math.min(150, at.accuracy) ? ('onsite' as const) : ('away' as const), siteName: near.s.name, distance: near.d };
}

export const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
/** ₹85.4 L, ₹1.12 Cr. */
export const short = (n: number) => (n >= 1e7 ? `₹${(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(1)} L` : inr(Math.round(n)));

/** Rows of a CSV file (quotes, commas and new lines inside quotes, CRLF, Excel's BOM). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') (row.push(cell.trim()), (cell = ''));
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

const FIELDS: Record<string, string[]> = {
  name: ['name', 'fullname', 'customername', 'buyername', 'contactname', 'yourname', 'sendername', 'leadname', 'username'],
  phone: ['phone', 'mobile', 'phonenumber', 'mobilenumber', 'mobileno', 'contact', 'contactnumber', 'whatsapp', 'whatsappnumber', 'userphone', 'phoneno', 'yourphone', 'contactno', 'leadphone', 'customerphone', 'customermobile', 'buyerphone'],
  email: ['email', 'emailid', 'emailaddress', 'useremail', 'youremail', 'mail', 'leademail', 'customeremail'],
  source: ['source', 'leadsource', 'platform', 'channel'],
  project: ['project', 'projectname', 'property', 'propertyname', 'campaign', 'campaignname', 'listing', 'listingname', 'listingtitle', 'propertytitle', 'projecttitle'],
  requirement: ['requirement', 'message', 'type', 'unittype', 'query', 'details', 'comments', 'configuration', 'bhk', 'yourmessage', 'remarks', 'msg', 'querytext'],
  budget: ['budget', 'budgetlakh', 'budgetinlakh', 'price'],
};
export type LeadFields = { name: string; phone: string; email: string; source: string; project: string; requirement: string; budget: string };
/** Finds our fields in whatever names a form, a portal or a spreadsheet uses ("Mobile No.", "full_name"). */
export function readLeadFields(raw: Record<string, unknown>): LeadFields {
  const flat = new Map<string, string>();
  const put = (k: string, v: unknown) => {
    if (typeof v === 'string' || typeof v === 'number') flat.set(k.toLowerCase().replace(/[^a-z0-9]/g, ''), String(v).trim());
  };
  for (const [k, v] of Object.entries(raw)) put(k, v);
  // Google Ads lead forms: [{ column_id: 'FULL_NAME', string_value: 'Asha' }]. Facebook-style: [{ name, values: [] }].
  for (const list of [raw.user_column_data, raw.field_data])
    if (Array.isArray(list))
      for (const f of list as Record<string, unknown>[]) if (f && typeof f === 'object') put(String(f.column_id ?? f.name ?? ''), f.string_value ?? (Array.isArray(f.values) ? f.values[0] : undefined));
  const pick = (k: string) => FIELDS[k].map((n) => flat.get(n)).find(Boolean) ?? '';
  const name = pick('name') || [flat.get('firstname'), flat.get('lastname')].filter(Boolean).join(' ');
  return { name, phone: pick('phone'), email: pick('email'), source: pick('source') || (raw.google_key || raw.user_column_data ? 'Google Ads' : ''), project: pick('project'), requirement: pick('requirement'), budget: pick('budget') };
}
/** Budget in lakh from "85", "85 L", "1.2 Cr" or "8500000". */
export function budgetLakh(raw: string): number | null {
  const m = raw.replace(/,/g, '').match(/\d+(\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  const v = /cr/i.test(raw) ? n * 100 : n >= 100000 ? n / 100000 : n;
  return v > 0 && v < 1e6 ? paise(v) : null;
}

/** A site's address was given out but nothing came for this long, or a connected site went quiet. */
const WAIT_DAYS = 3;
const QUIET_DAYS = 7;
export interface SiteHealth { state: 'chosen' | 'waiting' | 'connected'; askedAt: Date | string | null; testedAt: Date | string | null; lastAt: Date | string | null; problem: string | null; problemAt: Date | string | null }
/** One property site's status in words. attention: the admin has something to do. */
export function siteStatus(p: SiteHealth, now = Date.now()): { label: string; tone: Tone; attention?: string } {
  const t = (d: Date | string | null) => (d ? new Date(d).getTime() : 0);
  const days = (d: Date | string | null) => Math.floor((now - t(d)) / 864e5);
  if (p.problem && t(p.problemAt) > Math.max(t(p.lastAt), t(p.testedAt))) return { label: 'Needs attention', tone: 'bad', attention: p.problem };
  if (p.state === 'connected') {
    return days(p.lastAt) >= QUIET_DAYS ? { label: 'Gone quiet', tone: 'warn', attention: `No lead for ${days(p.lastAt)} days. Check your adverts there, and ask your account manager if leads are still being sent.` } : { label: 'Connected', tone: 'ok' };
  }
  if (p.testedAt) return { label: 'Test arrived', tone: 'ok' };
  if (p.state === 'waiting') return days(p.askedAt) >= WAIT_DAYS ? { label: 'Still waiting', tone: 'warn', attention: `Nothing has arrived for ${days(p.askedAt)} days. Remind your account manager.` } : { label: 'Waiting for the site', tone: 'steel' };
  return { label: 'Not started', tone: 'grey' };
}
/** A test delivery, by its flag or by a name such as "Test Lead". */
export const isTestLead = (raw: Record<string, unknown>, name: string) => raw.is_test === true || raw.is_test === 'true' || /^(test|dummy)( (lead|buyer|user|name|enquiry|customer))?$/i.test(name.trim());
/** Leads in one delivery: one record, a list, or a list inside "leads" or "data". */
export function leadRecords(body: unknown): Record<string, unknown>[] {
  const ok = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
  if (Array.isArray(body)) return body.filter(ok);
  if (!ok(body)) return [];
  for (const k of ['leads', 'lead', 'data']) {
    const v = body[k];
    if (Array.isArray(v) && v.some(ok)) return v.filter(ok);
    if (ok(v)) return [{ ...body, ...v }];
  }
  return [body];
}
