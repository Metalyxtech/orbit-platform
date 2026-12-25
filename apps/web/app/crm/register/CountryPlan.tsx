'use client';
import { useState } from 'react';
import type { Pick } from '@orbit/portal-crm/packages';
import { PlanPicker } from '@orbit/portal-crm/plan-picker';

const ZONES = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Riyadh', 'Asia/Qatar', 'Asia/Singapore', 'Europe/London', 'America/New_York', 'Australia/Perth', 'UTC'];

/** Registration: the country decides the prices, the property sites and the time zone offered. */
export function CountryPlan({ picked }: { picked: Pick }) {
  const [country, setCountry] = useState<string>(picked.market);
  const [zone, setZone] = useState(picked.market === 'uae' ? 'Asia/Dubai' : 'Asia/Kolkata');
  const market = country === 'uae' ? 'uae' : 'india';
  const listed = country === 'uae' || country === 'india';
  return (
    <>
      <label>
        Country
        <select name="country" value={country} onChange={(e) => (setCountry(e.target.value), setZone(e.target.value === 'uae' ? 'Asia/Dubai' : e.target.value === 'uk' ? 'Europe/London' : 'Asia/Kolkata'))}>
          <option value="india">India (₹)</option>
          <option value="uae">United Arab Emirates (AED)</option>
          <option value="uk">United Kingdom (£)</option>
          <option value="abroad">Any other country ($)</option>
        </select>
      </label>
      <label>
        Time zone
        <select name="timezone" value={zone} onChange={(e) => setZone(e.target.value)}>
          {ZONES.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </label>
      <PlanPicker key={market} mode="form" market={market} start={{ ...picked, sites: market === picked.market ? picked.sites : [] }} />
      {!listed && <p>These prices are for India. We send you the price in your currency.</p>}
    </>
  );
}
