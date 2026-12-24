'use client';
import { useId, useState, type ReactNode } from 'react';
import { encodePick, MAX_PEOPLE, MAX_SITES, PROPERTY_SITES, quote, quoteName, sitesText, type PayCycle, type Pick, type Quote } from '../packages';

const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;
export interface Picked { people: number; sites: number; cycle: PayCycle; quote: Quote }

function Stepper({ label, value, min, max, onChange, note }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void; note?: string }) {
  const id = useId();
  // Typed freely, tidied when the field is left: "1" on the way to "12" must not jump.
  const [text, setText] = useState<string | null>(null);
  const put = (n: number) => onChange(Math.min(max, Math.max(min, Math.floor(n) || min)));
  return (
    <div className="crm-count">
      <span id={id}>{label}{note && <small>{note}</small>}</span>
      <div>
        <button type="button" aria-label={`Fewer: ${label}`} disabled={value <= min} onClick={() => put(value - 1)}>−</button>
        <input inputMode="numeric" aria-labelledby={id} value={text ?? value} onFocus={(e) => e.target.select()} onChange={(e) => { const t = e.target.value.replace(/\D/g, '').slice(0, 3); setText(t); if (Number(t) >= min) put(Number(t)); }} onBlur={() => setText(null)} />
        <button type="button" aria-label={`More: ${label}`} disabled={value >= max} onClick={() => put(value + 1)}>+</button>
      </div>
    </div>
  );
}

/**
 * The company says how many people and which property sites; the best plan and its price follow.
 *  link:  landing page, ends in a button to the sign-up;
 *  form:  inside a form, its answer goes along as crmPeople and crmSites;
 *  count: Plan and billing, sites as a number, with the buttons passed in as `children`.
 */
export function PlanPicker({ mode, start, minPeople = 1, minSites = 0, cycle: first = 'yearly', children }: { mode: 'link' | 'form' | 'count'; start: Pick & { siteCount?: number }; minPeople?: number; minSites?: number; cycle?: PayCycle; children?: (p: Picked) => ReactNode }) {
  const [people, setPeople] = useState(Math.max(minPeople, start.people));
  const [ticked, setTicked] = useState(start.sites);
  const [count, setCount] = useState(Math.max(minSites, start.siteCount ?? 0));
  const [cycle, setCycle] = useState<PayCycle>(first);
  const sites = mode === 'count' ? count : ticked.length;
  const q = quote(people, sites);
  const saved = q.monthly * 12 - q.yearly;
  return (
    <div className="crm-picker">
      <div className="ask">
        <Stepper label="How many people will use it?" note="Sales, managers, accounts and HR" value={people} min={minPeople} max={MAX_PEOPLE} onChange={setPeople} />
        {mode === 'count' ? (
          <Stepper label="How many property sites?" note="99acres, Magicbricks, Housing.com and others" value={count} min={minSites} max={MAX_SITES} onChange={setCount} />
        ) : (
          <fieldset><legend>Where do you advertise?<small>Leads from these sites can come straight into the CRM. You can change this later.</small></legend>
            <div>{PROPERTY_SITES.map((s) => <label key={s.id}><input type="checkbox" checked={ticked.includes(s.id)} onChange={(e) => setTicked(e.target.checked ? [...ticked, s.id] : ticked.filter((x) => x !== s.id))} />{s.name}</label>)}</div></fieldset>
        )}
        {mode === 'form' && <><input type="hidden" name="crmPeople" value={people} /><input type="hidden" name="crmSites" value={ticked.join('.')} /></>}
      </div>
      <div className="answer">
        <div className="cycle" role="group" aria-label="Pay">{(['monthly', 'yearly'] as const).map((c) => <button key={c} type="button" aria-pressed={cycle === c} onClick={() => setCycle(c)}>{c === 'monthly' ? 'Monthly' : 'Yearly'}</button>)}</div>
        <div aria-live="polite">
          <p className="best">Best plan for you: <strong>{quoteName(q)}</strong></p>
          <p className="price">{rupees(q[cycle])} <small>a {cycle === 'yearly' ? 'year' : 'month'} + GST</small></p>
          <p className="each">{rupees(Math.round(q[cycle] / (cycle === 'yearly' ? 12 : 1) / q.people))} per person a month</p>
          <p className="save">{cycle === 'yearly' ? `${rupees(saved)} less than paying monthly` : `Pay yearly and save ${rupees(saved)}`}</p>
          <ul><li>{q.people} people</li><li>{sitesText(q.sites)[0].toUpperCase() + sitesText(q.sites).slice(1)}, connection included</li><li>{q.credits.toLocaleString('en-IN')} WhatsApp messages a month, free</li><li>Every CRM feature, unlimited leads and projects</li></ul>
        </div>
        {mode === 'link' && <a className="btn main" href={`/crm/start?mode=new&plan=${encodePick({ people, sites: ticked })}`}>Start free with this plan</a>}
        {children?.({ people: q.people, sites, cycle, quote: q })}
      </div>
    </div>
  );
}
