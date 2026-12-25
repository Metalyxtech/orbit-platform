'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Button, Chip, ConfirmDialog, Field, Toggle } from '@orbit/ui';
import { PRICES } from '../packages';
import { addRuleAction, addSiteAction, connectWhatsAppAction, disconnectWhatsAppAction, generateUnitsAction, loadSampleAction, removeRuleAction, removeSampleAction, removeSiteAction, rotateSecretAction, saveProjectAction, saveSettingsAction, saveTemplateAction } from '../actions';
import { DEFAULT_PLAN, planTotal, sourcesIn } from '../config';
import type { ConnectPage } from '../server/admin';
import { Copy } from './Copy';
import { ago } from './format';
import { PropertySites } from './PropertySites';
import { useMarket } from './market';
import { useRun } from './useRun';

export function SampleButtons({ has, empty }: { has: boolean; empty: boolean }) {
  const { busy, run } = useRun();
  if (empty) return <Button disabled={busy} onClick={() => void run(() => loadSampleAction(), 'Sample project added')}>Try it with sample data</Button>;
  if (has) return <Button disabled={busy} onClick={() => void run(() => removeSampleAction(), 'Sample data removed')}>Remove sample data</Button>;
  return null;
}

type Project = { id: string; name: string; location: string | null; reraNo: string | null; possession: string | null; rate: number; floorRise: number; parkingPrice: number; amenitiesPrice: number; plan: { name: string; pct: number }[]; active: boolean; units: number; available: number; booked: number };
const MONEY = [['rate', 'Rate per sq ft ({c})', ''], ['floorRise', 'Extra per floor ({c} per sq ft)', 'Added for each floor above the first'], ['parkingPrice', 'One parking space ({c})', ''], ['amenitiesPrice', 'Amenities and club ({c})', '']] as const;

export function ProjectsAdmin({ projects }: { projects: Project[] }) {
  const M = useMarket();
  const { inr } = M;
  const { busy, run } = useRun();
  const [edit, setEdit] = useState<Partial<Project> | null>(null);
  const [plan, setPlan] = useState(DEFAULT_PLAN);
  const [units, setUnits] = useState<Project | null>(null);
  const [stack, setStack] = useState([{ type: M.units[1], area: '', facing: '' }]);
  const [tower, setTower] = useState({ tower: 'A', from: '1', to: '10' });
  const open = (p: Partial<Project>) => (setEdit(p), setPlan(p.plan?.length ? p.plan : DEFAULT_PLAN));
  const total = planTotal(plan);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const num = (k: string) => Number(f[k]) || 0;
    if (await run(() => saveProjectAction({ id: edit?.id, name: f.name, location: f.location, reraNo: f.reraNo, possession: f.possession, rate: num('rate'), floorRise: num('floorRise'), parkingPrice: num('parkingPrice'), amenitiesPrice: num('amenitiesPrice'), plan, active: f.active === 'on' }), 'Project saved')) setEdit(null);
  }
  const count = Math.max(0, Number(tower.to) - Number(tower.from) + 1) * stack.length;
  return (
    <>
      <div><Button variant="primary" onClick={() => open({ active: true })}>Add project</Button></div>
      <div className="crm-cards">
        {projects.map((p) => (
          <article key={p.id} className="o-panel"><h2>{p.name}</h2><p className="muted">{[p.location, p.possession ? `ready ${p.possession}` : null, p.active ? null : 'hidden from sales'].filter(Boolean).join(', ')}</p>
            <p>{p.units} units, {p.available} available, {p.booked} booked. {inr(p.rate)} per sq ft.</p>
            <div className="o-row crm-wrap"><Button size="small" onClick={() => open(p)}>Prices and payment plan</Button><Button size="small" onClick={() => setUnits(p)}>Add units</Button><Link className="o-btn small" href={`/estatedesk/units?project=${p.id}`}>See units</Link></div></article>
        ))}
      </div>
      <ConfirmDialog open={!!edit} wide title={edit?.id ? 'Edit project' : 'Add a project'} confirmLabel="Save project" confirmDisabled={busy || total !== 100} onCancel={() => setEdit(null)} onConfirm={() => (document.getElementById('crm-project') as HTMLFormElement | null)?.requestSubmit()}>
        {edit && (
          <form id="crm-project" onSubmit={save} className="o-stack">
            <div className="crm-form">
              <Field label="Project name"><input className="o-input" name="name" required minLength={2} defaultValue={edit.name} /></Field><Field label="Place"><input className="o-input" name="location" defaultValue={edit.location ?? ''} placeholder={M.place} /></Field>
              <Field label="RERA number"><input className="o-input" name="reraNo" defaultValue={edit.reraNo ?? ''} /></Field><Field label="Ready by"><input className="o-input" name="possession" defaultValue={edit.possession ?? ''} placeholder="Dec 2028" /></Field>
              {MONEY.map(([k, l, help]) => <Field key={k} label={l.replace('{c}', M.symbol)} help={help || undefined}><input className="o-input" name={k} type="number" min={0} step="any" defaultValue={edit[k] ?? ''} /></Field>)}
            </div>
            <label className="o-row"><input type="checkbox" className="o-check" name="active" defaultChecked={edit.active ?? true} /> Show this project to the sales team</label>
            <h3>Payment stages <Chip tone={total === 100 ? 'ok' : 'bad'}>{total}%</Chip></h3>
            {plan.map((s, i) => <div key={i} className="crm-stage"><input className="o-input" aria-label={`Stage ${i + 1}`} value={s.name} onChange={(e) => setPlan(plan.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} /><input className="o-input" type="number" min={0} max={100} step="any" aria-label={`Stage ${i + 1} percent`} value={s.pct} onChange={(e) => setPlan(plan.map((x, j) => (j === i ? { ...x, pct: Number(e.target.value) } : x)))} /><Button size="small" aria-label={`Remove ${s.name}`} onClick={() => setPlan(plan.filter((_, j) => j !== i))}>Remove</Button></div>)}
            <div><Button size="small" onClick={() => setPlan([...plan, { name: '', pct: Math.max(0, 100 - total) }])}>Add stage</Button></div>
            <p className="faint">Changes apply to new bookings. Bookings already made keep their stages and price.</p>
            <button type="submit" hidden />
          </form>
        )}
      </ConfirmDialog>
      <ConfirmDialog open={!!units} wide title={`Add units to ${units?.name ?? ''}`} confirmLabel={`Add ${count} units`} confirmDisabled={busy || !count || stack.some((s) => !Number(s.area))} onCancel={() => setUnits(null)} onConfirm={async () => { const r = await run(() => generateUnitsAction({ projectId: units!.id, ...tower, stack }), 'Units added'); if (r) setUnits(null); }}>
        <div className="o-stack">
          <p className="muted">Describe one floor once. The same units are made on every floor, numbered {tower.tower || 'A'}-0101, {tower.tower || 'A'}-0102 and so on.</p>
          <div className="crm-form three"><Field label="Tower or block"><input className="o-input" value={tower.tower} maxLength={12} onChange={(e) => setTower({ ...tower, tower: e.target.value })} /></Field><Field label="From floor"><input className="o-input" type="number" min={0} value={tower.from} onChange={(e) => setTower({ ...tower, from: e.target.value })} /></Field><Field label="To floor"><input className="o-input" type="number" min={0} value={tower.to} onChange={(e) => setTower({ ...tower, to: e.target.value })} /></Field></div>
          {stack.map((s, i) => { const set = (v: Partial<typeof s>) => setStack(stack.map((x, j) => (j === i ? { ...x, ...v } : x))); return (
            <div key={i} className="crm-stage four"><select className="o-select" aria-label="Type" value={s.type} onChange={(e) => set({ type: e.target.value })}>{M.units.map((t) => <option key={t}>{t}</option>)}</select><input className="o-input" type="number" placeholder="Area in sq ft" aria-label="Area in sq ft" value={s.area} onChange={(e) => set({ area: e.target.value })} /><input className="o-input" placeholder="Facing" aria-label="Facing" value={s.facing} onChange={(e) => set({ facing: e.target.value })} /><Button size="small" disabled={stack.length === 1} onClick={() => setStack(stack.filter((_, j) => j !== i))}>Remove</Button></div>); })}
          <div><Button size="small" onClick={() => setStack([...stack, { ...stack[stack.length - 1] }])}>Add another unit on the floor</Button></div>
        </div>
      </ConfirmDialog>
    </>
  );
}

type Settings = { cfg: { discountLimit: number; holdHours: number; gstPct: number; stampPct: number; regPct: number; workStart: string; graceMinutes: number; selfieRequired: boolean; autoAssign: boolean; legalName: string | null; gstin: string | null; address: string | null }; people: { id: string; name: string }[]; projects: { id: string; name: string }[]; sites: { id: string; name: string; lat: number; lng: number; radiusM: number }[]; rules: { id: string; source: string | null; project: string | null; owner: string }[] };
export function SettingsAdmin({ d }: { d: Settings }) {
  const M = useMarket();
  const { busy, run, toast } = useRun();
  const [c, setC] = useState({ ...d.cfg, legalName: d.cfg.legalName ?? '', gstin: d.cfg.gstin ?? '', address: d.cfg.address ?? '' });
  const [site, setSite] = useState({ name: '', at: '', radiusM: '200' });
  const [rule, setRule] = useState({ source: '', projectId: '', ownerId: '' });
  const num = (k: 'discountLimit' | 'holdHours' | 'gstPct' | 'stampPct' | 'regPct' | 'graceMinutes', label: string, help?: string) => <Field label={label} help={help}><input className="o-input" type="number" min={0} step="any" value={c[k]} onChange={(e) => setC({ ...c, [k]: Number(e.target.value) })} /></Field>;
  const here = () => navigator.geolocation?.getCurrentPosition((p) => setSite((s) => ({ ...s, at: `${p.coords.latitude.toFixed(6)}, ${p.coords.longitude.toFixed(6)}` })), () => toast('Location is off in this browser. Copy the numbers from Google Maps instead.', 'bad'), { enableHighAccuracy: true });
  const point = site.at.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  return (
    <div className="o-stack crm-narrow">
      <section className="o-panel"><h2>Selling</h2><div className="crm-form">{num('discountLimit', 'Discount an executive may give (%)', 'More than this goes to the manager')}{num('holdHours', 'Hours a unit is held')}{num('gstPct', `${M.tax} (%)`)}{num('stampPct', `${M.duty} (%)`, M.dutyHelp)}{num('regPct', 'Registration (%)', M.id === 'india' ? M.dutyHelp : undefined)}</div></section>
      <section className="o-panel"><h2>On your invoices</h2><div className="crm-form"><Field label="Company name on invoices"><input className="o-input" value={c.legalName} onChange={(e) => setC({ ...c, legalName: e.target.value })} /></Field><Field label={M.taxId}><input className="o-input" value={c.gstin} maxLength={15} onChange={(e) => setC({ ...c, gstin: e.target.value })} /></Field><Field label="Address"><textarea className="o-input" rows={2} value={c.address} onChange={(e) => setC({ ...c, address: e.target.value })} /></Field></div></section>
      <section className="o-panel"><h2>Check-in</h2><div className="crm-form"><Field label="Work starts at"><input className="o-input" type="time" value={c.workStart} onChange={(e) => setC({ ...c, workStart: e.target.value })} /></Field>{num('graceMinutes', 'Minutes before it counts as late')}</div><Toggle checked={c.selfieRequired} onChange={(v) => setC({ ...c, selfieRequired: v })} label="Ask for a selfie" /></section>
      <div><Button variant="primary" disabled={busy} onClick={() => void run(() => saveSettingsAction(c), 'Settings saved')}>Save settings</Button></div>

      <section className="o-panel"><h2>Offices and sites</h2><p className="muted">A check-in inside one of these circles shows as on site. Outside all of them it shows as away.</p>
        {d.sites.map((s) => <div key={s.id} className="crm-task"><div><strong>{s.name}</strong><small>within {s.radiusM} m, <a href={`https://www.google.com/maps?q=${s.lat},${s.lng}`} target="_blank" rel="noreferrer">see on map</a></small></div><Button size="small" onClick={() => void run(() => removeSiteAction({ id: s.id }), 'Removed')}>Remove</Button></div>)}
        <div className="crm-form three"><Field label="Name"><input className="o-input" value={site.name} placeholder="Head office" onChange={(e) => setSite({ ...site, name: e.target.value })} /></Field><Field label="Location" help="In Google Maps, right-click the place and click the two numbers to copy them"><input className="o-input" value={site.at} placeholder="10.0159, 76.3419" onChange={(e) => setSite({ ...site, at: e.target.value })} /></Field><Field label="Circle (metres)"><input className="o-input" type="number" min={30} value={site.radiusM} onChange={(e) => setSite({ ...site, radiusM: e.target.value })} /></Field></div>
        <div className="o-row crm-wrap"><Button disabled={busy || !point || !site.name.trim()} onClick={async () => { if (await run(() => addSiteAction({ name: site.name, lat: point![1], lng: point![2], radiusM: site.radiusM }), 'Place added')) setSite({ name: '', at: '', radiusM: '200' }); }}>Add place</Button><Button onClick={here}>Use where I am now</Button></div></section>

      <section className="o-panel"><h2>Who gets new leads</h2><Toggle checked={c.autoAssign} onChange={(v) => (setC({ ...c, autoAssign: v }), void run(() => saveSettingsAction({ ...c, autoAssign: v }), 'Saved'))} label="Share new leads among the sales executives in turn" />
        {d.rules.map((r) => <div key={r.id} className="crm-task"><div><strong>{[r.source, r.project].filter(Boolean).join(', ')}</strong><small>goes to {r.owner}</small></div><Button size="small" onClick={() => void run(() => removeRuleAction({ id: r.id }), 'Removed')}>Remove</Button></div>)}
        <div className="crm-form three"><Field label="Leads from"><select className="o-select" value={rule.source} onChange={(e) => setRule({ ...rule, source: e.target.value })}><option value="">Any source</option>{sourcesIn(M.id).map((s) => <option key={s}>{s}</option>)}</select></Field><Field label="For project"><select className="o-select" value={rule.projectId} onChange={(e) => setRule({ ...rule, projectId: e.target.value })}><option value="">Any project</option>{d.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field><Field label="Always go to"><select className="o-select" value={rule.ownerId} onChange={(e) => setRule({ ...rule, ownerId: e.target.value })}><option value="">Choose</option>{d.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field></div>
        <div><Button disabled={busy || !rule.ownerId || !(rule.source || rule.projectId)} onClick={async () => { if (await run(() => addRuleAction(rule), 'Rule added')) setRule({ source: '', projectId: '', ownerId: '' }); }}>Add rule</Button></div></section>
    </div>
  );
}

type Guide = { id: string; name: string; detail: string; steps: string[]; address?: boolean };
const GUIDES: Guide[] = [
  { id: 'Website', name: 'Your website', detail: 'WordPress, or any contact form', address: true, steps: ['Open your form’s settings. In WordPress, use a form plugin that has a “Webhook” option (WPForms, Gravity Forms, Elementor Forms).', 'Choose method POST and paste the address below.', 'Send the fields name, phone, email and message.', 'Submit your form once. The lead appears under Leads.'] },
  { id: 'Google Ads', name: 'Google Ads lead form', detail: 'Direct, no other tool needed', address: true, steps: ['In Google Ads, open your lead form asset and find “Export leads from Google Ads”.', 'Open “Other data integration options”.', 'Webhook URL: paste the address below. Key: paste the lead key.', 'Click “Send test data”. Google should say it worked. Test data is not saved as a lead.'] },
  { id: 'Facebook', name: 'Facebook and Instagram lead ads', detail: 'Through Zapier, Make or Pabbly Connect', address: true, steps: ['Make an account on Zapier, Make or Pabbly Connect. Check their price first; the free plans are limited.', 'Trigger: Facebook Lead Ads, new lead. Sign in with Facebook and choose your page and form.', 'Action: Webhook, POST. Paste the address below.', 'Map full name to name and phone number to phone. Add source with the value Facebook. Test it, then switch it on.'] },
  { id: 'Google Forms', name: 'Google Forms or Google Sheets', detail: 'Free, with a small script', steps: ['Open the Google Sheet with the answers, then Extensions, Apps Script.', 'Delete what is there and paste the script below. Save.', 'Open Triggers (the clock), Add trigger, function sendLead, event “On form submit”. Allow access.', 'Send your form once and check Leads.'] },
];

export function ConnectAdmin({ d, origin, serverReady }: { d: ConnectPage; origin: string; serverReady: boolean }) {
  const M = useMarket();
  const { busy, run } = useRun();
  const [open, setOpen] = useState<string | null>(null);
  const [wa, setWa] = useState({ phoneId: '', token: '', appSecret: '' });
  const [ask, setAsk] = useState(false);
  const [tpl, setTpl] = useState<{ id?: string; name: string; body: string; metaName?: string; metaLang?: string } | null>(null);
  const url = `${origin}/api/crm/leads/${d.companyId}?key=${d.leadSecret}`;
  const seen = (s: string) => d.seen.find((x) => x.source === s);
  const script = `function sendLead(e) {\n  var a = e.namedValues, body = { source: 'Google Forms' };\n  for (var k in a) body[k] = a[k][0];\n  UrlFetchApp.fetch('${url}', {\n    method: 'post', contentType: 'application/json',\n    payload: JSON.stringify(body)\n  });\n}`;
  return (
    <div className="o-stack crm-narrow">
      <section className="o-panel crm-first"><h2>Fastest: share your enquiry page</h2><p>It is ready now and needs no setup. Put it in your WhatsApp status, Instagram bio, Google Business profile or a QR code. Every enquiry becomes a lead.</p><Copy label="Page" value={`${origin}/enquiry/${d.companyId}`} /><a href={`/enquiry/${d.companyId}`} target="_blank" rel="noreferrer">Open the page</a></section>
      {d.portals && <PropertySites d={d.portals} company={d.company} address={`${origin}/api/crm/leads/${d.companyId}`} />}
      <h2>Other lead sources</h2>

      {GUIDES.map((g) => { const s = seen(g.id) ?? (g.id === 'Facebook' ? seen('Instagram') : undefined); return (
        <section key={g.id} className="o-panel crm-guide"><button type="button" aria-expanded={open === g.id} onClick={() => setOpen(open === g.id ? null : g.id)}><span><strong>{g.name}</strong><small>{g.detail}</small></span>{s ? <Chip tone="ok">{s.n} leads, last <span suppressHydrationWarning>{ago(s.last)}</span> ago</Chip> : <Chip>No leads yet</Chip>}</button>
          {open === g.id && <><ol>{g.steps.map((x) => <li key={x}>{x}</li>)}</ol>{g.address && <Copy label="Address" value={g.id === 'Google Ads' ? `${origin}/api/crm/leads/${d.companyId}` : `${url}&source=${encodeURIComponent(g.id)}`} />}{g.id === 'Google Ads' && <Copy label="Lead key" value={d.leadSecret} />}{g.id === 'Google Forms' && <><pre>{script}</pre><Copy label="Script" value={script} /></>}</>}
        </section>); })}

      <section className="o-panel crm-guide"><button type="button" aria-expanded={open === 'wa'} onClick={() => setOpen(open === 'wa' ? null : 'wa')}><span><strong>WhatsApp Business number</strong><small>Send and receive inside the CRM. “Open in WhatsApp” already works without this.</small></span>{d.waConnected ? <Chip tone="ok">Connected</Chip> : <Chip>Not connected</Chip>}</button>
        {open === 'wa' && d.credits?.hosted && <><p>SteelConnect360 runs this number for you and pays Meta for the messages in your plan.</p><p><strong>{d.credits.left.toLocaleString('en-IN')}</strong> of {d.credits.limit.toLocaleString('en-IN')} free messages left this month. A reply or an update counts as 1, a marketing message as {PRICES[M.id].marketing}.</p></>}
        {open === 'wa' && !d.credits?.hosted && (<>
          {!d.waConnected && d.credits && <div className="o-banner info">Your plan includes {d.credits.limit.toLocaleString('en-IN')} free messages a month. Ask in the help chat and SteelConnect360 sets up the number with you. The steps below are for using your own Meta account, which Meta bills to you.</div>}
          {!serverReady && <div className="o-banner">SteelConnect360 has to switch on WhatsApp connections for this server first (accountingTokenKey).</div>}
          <ol>
            <li>Get a phone number that is not used in any WhatsApp app.</li>
            <li>Go to developers.facebook.com, My Apps, Create app, and choose WhatsApp. Link your Meta Business account.</li>
            <li>Under WhatsApp, API Setup, add your number and confirm the code. Copy the Phone number ID.</li>
            <li>In Business settings, System users, add a system user, give it your app and WhatsApp account, and generate a token that never expires with whatsapp_business_messaging. Copy it.</li>
            <li>In App settings, Basic, copy the App secret. Paste all three below and connect.</li>
            <li>Under WhatsApp, Configuration, paste the callback address and verify token below, then subscribe to messages.</li>
            <li>Add a payment method in WhatsApp Manager. Meta charges you directly for template messages.</li>
          </ol>
          <Copy label="Callback address" value={`${origin}/api/crm/whatsapp/${d.companyId}`} /><Copy label="Verify token" value={d.verifyToken} />
          {d.waConnected ? <div className="o-row crm-wrap"><span className="muted">Phone number ID {d.waPhoneId}</span><Button disabled={busy} onClick={() => void run(() => disconnectWhatsAppAction(), 'Disconnected')}>Disconnect</Button></div> : (
            <div className="o-stack"><Field label="Phone number ID"><input className="o-input" inputMode="numeric" value={wa.phoneId} onChange={(e) => setWa({ ...wa, phoneId: e.target.value })} /></Field><Field label="Access token"><input className="o-input" type="password" autoComplete="off" value={wa.token} onChange={(e) => setWa({ ...wa, token: e.target.value })} /></Field><Field label="App secret"><input className="o-input" type="password" autoComplete="off" value={wa.appSecret} onChange={(e) => setWa({ ...wa, appSecret: e.target.value })} /></Field><div><Button variant="primary" disabled={busy || !serverReady} onClick={async () => { if (await run(() => connectWhatsAppAction(wa), 'WhatsApp details saved')) setWa({ phoneId: '', token: '', appSecret: '' }); }}>Connect</Button></div></div>)}
        </>)}
      </section>

      <section className="o-panel"><div className="o-panel-head"><h2>Message templates</h2><Button size="small" onClick={() => setTpl({ name: '', body: '' })}>Add template</Button></div>
        {d.templates.map((t) => <div key={t.id} className="crm-task"><div><strong>{t.name}</strong><small>{t.body}</small></div><Button size="small" onClick={() => setTpl({ ...t, metaName: t.metaName ?? '' })}>Edit</Button></div>)}</section>
      <section className="o-panel"><h2>Change the lead key</h2><p className="muted">Do this if the address was shared with the wrong person. Website, Google and Facebook connections then need the new address, and the WhatsApp verify token changes too. Property sites have their own addresses and are not affected.</p><Button onClick={() => setAsk(true)}>Make a new key</Button></section>

      <ConfirmDialog open={ask} title="Make a new lead key?" confirmLabel="Make new key" variant="danger" confirmDisabled={busy} onCancel={() => setAsk(false)} onConfirm={async () => { if (await run(() => rotateSecretAction(), 'New key made')) setAsk(false); }}><p>Leads stop coming in from connected sources until you paste the new address there.</p></ConfirmDialog>
      <ConfirmDialog open={!!tpl} title={tpl?.id ? 'Edit template' : 'Add a template'} confirmLabel="Save" confirmDisabled={busy} onCancel={() => setTpl(null)} onConfirm={async () => { if (await run(() => saveTemplateAction({ id: tpl!.id, name: tpl!.name, body: tpl!.body, metaName: tpl!.metaName, metaLang: tpl!.metaLang }), 'Template saved')) setTpl(null); }}>
        {tpl && <div className="o-stack"><Field label="Name"><input className="o-input" value={tpl.name} onChange={(e) => setTpl({ ...tpl, name: e.target.value })} /></Field><Field label="Message" help="{name}, {project}, {owner} and {company} are filled in for you"><textarea className="o-input" rows={5} value={tpl.body} onChange={(e) => setTpl({ ...tpl, body: e.target.value })} /></Field>
          {d.waConnected && <div className="crm-form"><Field label="Approved name in WhatsApp Manager" help="Use {{1}}, {{2}} there, in the same order as here"><input className="o-input" value={tpl.metaName ?? ''} placeholder="first_reply" onChange={(e) => setTpl({ ...tpl, metaName: e.target.value })} /></Field><Field label="Its language"><input className="o-input" value={tpl.metaLang ?? 'en'} onChange={(e) => setTpl({ ...tpl, metaLang: e.target.value })} /></Field></div>}</div>}
      </ConfirmDialog>
    </div>
  );
}
