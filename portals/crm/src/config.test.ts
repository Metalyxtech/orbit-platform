import { describe, expect, it } from 'vitest';
import { budgetLakh, costSheet, DEFAULT_PLAN, emi, fillTemplate, normalizePhone, parseCsv, placeOf, planTotal, readLeadFields, splitPlan, templateParams, unitStatus } from './config';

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
    for (const p of ['98470 21436', '+91-98470-21436', '098470 21436', '0091 9847021436']) expect(normalizePhone(p)).toBe('919847021436');
    expect(normalizePhone('12345')).toBeNull();
  });
  it('reads website, spreadsheet, Google Ads and Facebook field names', () => {
    expect(readLeadFields({ 'Full Name': 'Asha', 'Mobile No.': 9847021436 })).toMatchObject({ name: 'Asha', phone: '9847021436' });
    expect(readLeadFields({ google_key: 'k', user_column_data: [{ column_id: 'FULL_NAME', string_value: 'Ravi' }, { column_id: 'PHONE_NUMBER', string_value: '+919847021436' }] })).toMatchObject({ name: 'Ravi', phone: '+919847021436', source: 'Google Ads' });
    expect(readLeadFields({ field_data: [{ name: 'full_name', values: ['Meera'] }, { name: 'phone_number', values: ['+919847021436'] }] })).toMatchObject({ name: 'Meera', phone: '+919847021436' });
  });
  it('reads budgets in lakh', () => {
    expect(budgetLakh('1.2 Cr')).toBe(120);
    expect(budgetLakh('85')).toBe(85);
    expect(budgetLakh('8,500,000')).toBe(85);
    expect(budgetLakh('open')).toBeNull();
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
