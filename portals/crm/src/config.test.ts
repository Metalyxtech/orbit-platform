import { describe, expect, it } from 'vitest';
import { costSheet, DEFAULT_PLAN, emi, fillTemplate, isTestLead, leadRecords, parseCsv, placeOf, planTotal, readLeadFields, siteStatus, splitPlan, templateParams, unitStatus } from './config';
import { MARKETS } from './market';

const { india, uae } = MARKETS;

describe('price', () => {
  const project = { rate: 5000, floorRise: 20, parkingPrice: 300000, amenitiesPrice: 200000 };
  const rates = { gstPct: 5, stampPct: 8, regPct: 2 };
  it('adds floor rise, parking, amenities and taxes, and discounts the list price only', () => {
    const c = costSheet({ area: 1000, floor: 11, price: null }, project, rates, { parking: 1, discountPct: 2 });
    expect(c.list).toBe(5_200_000);
    expect(c.discount).toBe(104_000);
    expect(c.agreement).toBe(5_200_000 - 104_000 + 500_000);
    expect(c.total).toBe(c.agreement + c.gst + c.stamp + c.registration);
  });
  it('uses the unit’s own price when it has one', () => expect(costSheet({ area: 1000, floor: 5, price: 7_000_000 }, project, rates, { parking: 0, discountPct: 0 }).list).toBe(7_000_000));
  it('splits the payment plan without losing a rupee', () => {
    expect(planTotal(DEFAULT_PLAN)).toBe(100);
    const s = splitPlan(DEFAULT_PLAN, 5_596_001, 279_801);
    expect(s.reduce((n, x) => n + x.taxable, 0)).toBe(5_596_001);
    expect(s.reduce((n, x) => n + x.gst, 0)).toBe(279_801);
  });
  it('works out a loan instalment', () => {
    expect(emi(5_000_000, 8.5, 20)).toBe(43_391);
    expect(emi(1_200_000, 0, 10)).toBe(10_000);
    expect(emi(0, 8, 20)).toBe(0);
  });
});

describe('leads from anywhere', () => {
  it('sees one buyer behind different spellings of a number', () => {
    for (const p of ['98470 21436', '+91-98470-21436', '098470 21436', '0091 9847021436']) expect(india.phone(p)).toBe('919847021436');
    expect(india.phone('12345')).toBeNull();
  });
  it('reads website, spreadsheet, Google Ads and Facebook field names', () => {
    expect(readLeadFields({ 'Full Name': 'Asha', 'Mobile No.': 9847021436 })).toMatchObject({ name: 'Asha', phone: '9847021436' });
    expect(readLeadFields({ google_key: 'k', user_column_data: [{ column_id: 'FULL_NAME', string_value: 'Ravi' }, { column_id: 'PHONE_NUMBER', string_value: '+919847021436' }] })).toMatchObject({ name: 'Ravi', phone: '+919847021436', source: 'Google Ads' });
    expect(readLeadFields({ field_data: [{ name: 'full_name', values: ['Meera'] }, { name: 'phone_number', values: ['+919847021436'] }] })).toMatchObject({ name: 'Meera', phone: '+919847021436' });
  });
  it('reads budgets in lakh', () => {
    expect(india.budget.read('1.2 Cr')).toBe(120);
    expect(india.budget.read('85')).toBe(85);
    expect(india.budget.read('8,500,000')).toBe(85);
    expect(india.budget.read('open')).toBeNull();
  });
  it('reads CSV files from Excel', () => expect(parseCsv('\uFEFFName,Phone\r\n"Rao, Asha","98470 21436"\r\n\r\n"Say ""hi""",1')).toEqual([['Name', 'Phone'], ['Rao, Asha', '98470 21436'], ['Say "hi"', '1']]));
});

it('fills templates, and gives WhatsApp the values in order', () => {
  const v = { name: 'Asha', project: 'Green Park', owner: 'Ravi', company: 'ABC' };
  expect(fillTemplate('Hi {name}, {owner} here', v)).toBe('Hi Asha, Ravi here');
  expect(templateParams('Hi {name}, {owner} here', v)).toEqual(['Asha', 'Ravi']);
});
it('knows whether a check-in was at the office', () => {
  const office = [{ name: 'Office', lat: 10.0159, lng: 76.3419, radiusM: 200 }];
  expect(placeOf({ lat: 10.0162, lng: 76.342, accuracy: 20 }, office).place).toBe('onsite');
  expect(placeOf({ lat: 10.05, lng: 76.34, accuracy: 5000 }, office).place).toBe('away');
  expect(placeOf(null, office).place).toBe('unknown');
});
it('puts a unit back on sale when its hold runs out', () => {
  expect(unitStatus({ status: 'held', holdUntil: new Date(Date.now() - 1000) })).toBe('available');
  expect(unitStatus({ status: 'held', holdUntil: new Date(Date.now() + 60000) })).toBe('held');
});

describe('property sites', () => {
  const now = Date.parse('2027-01-20T10:00:00Z');
  const ago = (d: number) => new Date(now - d * 864e5);
  const base = { state: 'waiting' as const, askedAt: ago(1), testedAt: null, lastAt: null, problem: null, problemAt: null };
  it('says when the admin has something to do', () => {
    expect(siteStatus({ ...base, state: 'chosen', askedAt: null }, now)).toEqual({ label: 'Not started', tone: 'grey' });
    expect(siteStatus(base, now).attention).toBeUndefined();
    expect(siteStatus({ ...base, askedAt: ago(4) }, now).attention).toContain('4 days');
    expect(siteStatus({ ...base, state: 'connected', lastAt: ago(2) }, now).label).toBe('Connected');
    expect(siteStatus({ ...base, state: 'connected', lastAt: ago(9) }, now).attention).toContain('9 days');
    expect(siteStatus({ ...base, state: 'connected', lastAt: ago(1), problem: 'No phone', problemAt: ago(0) }, now).tone).toBe('bad');
    expect(siteStatus({ ...base, state: 'connected', lastAt: ago(0), problem: 'No phone', problemAt: ago(1) }, now).tone).toBe('ok');
  });
  it('knows a test lead from a buyer', () => {
    expect(isTestLead({}, 'Test Lead')).toBe(true);
    expect(isTestLead({ is_test: 'true' }, 'Asha')).toBe(true);
    expect(isTestLead({}, 'Testa Rossi')).toBe(false);
  });
  it('finds the leads in whatever wrapping they come in', () => {
    expect(leadRecords([{ a: 1 }, 'x', { a: 2 }])).toHaveLength(2);
    expect(leadRecords({ leads: [{ a: 1 }, { a: 2 }] })).toHaveLength(2);
    expect(leadRecords({ id: 9, data: { phone: '1' } })).toEqual([{ id: 9, data: { phone: '1' }, phone: '1' }]);
    expect(leadRecords('nope')).toEqual([]);
  });
});

describe('the UAE', () => {
  it('knows one buyer by local, Emirati and Indian numbers', () => {
    for (const p of ['050 123 4567', '50 123 4567', '+971 50 123 4567', '00971501234567']) expect(uae.phone(p)).toBe('971501234567');
    expect(uae.phone('04 123 4567')).toBe('97141234567');
    expect(uae.phone('98470 21436')).toBe('919847021436');
    expect(uae.phone('12345')).toBeNull();
  });
  it('reads budgets in thousands and millions, and shows them back the same', () => {
    for (const [raw, v] of [['850K', 8.5], ['1.5M', 15], ['1.5 million', 15], ['AED 1,500,000', 15], ['1.5', 15], ['850', 8.5]] as const) expect(uae.budget.read(raw), raw).toBe(v);
    for (const v of [0.5, 8.5, 15, 123.4]) expect(uae.budget.read(uae.budget.write(v))).toBe(v);
    expect(uae.budget.read('open')).toBeNull();
  });
  it('writes money its own way', () => {
    expect([uae.inr(1250000), uae.short(1250000), uae.short(850000), uae.short(999)]).toEqual(['AED 1,250,000', 'AED 1.25M', 'AED 850K', 'AED 999']);
    expect([india.inr(1250000), india.short(1250000), india.short(12500000)]).toEqual(['₹12,50,000', '₹12.5 L', '₹1.25 Cr']);
  });
});
