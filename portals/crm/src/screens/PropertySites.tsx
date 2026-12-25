'use client';
import { useState } from 'react';
import { Button, Chip, ConfirmDialog, Field } from '@orbit/ui';
import { addPortalAction, askedPortalAction, matchListingAction, newPortalKeyAction, portalOwnerAction, removePortalAction } from '../actions';
import { siteStatus } from '../config';
import { PROPERTY_SITES, sitesIn, sitesText } from '../packages';
import type { PortalsPage } from '../server/portals';
import { Copy } from './Copy';
import { ago } from './format';
import { useMarket } from './market';
import { useRun } from './useRun';

type Site = PortalsPage['rows'][number];

/** Connect lead sources > property sites: add one, send its address to the site, watch the leads arrive. */
export function PropertySites({ d, company, address }: { d: PortalsPage; company: string; address: string }) {
  const { busy, run, refresh, refreshing } = useRun();
  const { id: market } = useMarket();
  const [open, setOpen] = useState<string | null>(null);
  const [other, setOther] = useState<string | null>(null);
  const [gone, setGone] = useState<Site | null>(null);
  const [fresh, setFresh] = useState<Site | null>(null);
  const full = d.limit !== null && d.rows.length >= d.limit;
  const free = sitesIn(market).filter((s) => !d.rows.some((r) => r.site === s.id));
  async function add(site: string, name?: string) {
    const r = await run(() => addPortalAction({ site, name }));
    if (r) (setOpen(r.id), setOther(null));
  }
  return (
    <section className="o-panel crm-sites">
      <div className="o-panel-head"><h2>Property sites</h2><Chip>{d.limit === null ? `${d.rows.length} added, no limit` : `${d.rows.length} of ${d.limit} used`}</Chip></div>
      <p className="muted">Enquiries from these sites come straight into Leads. Connecting is included in your plan; you pay the site only for your adverts there.</p>
      {d.rows.map((p) => {
        const s = siteStatus(p);
        const isOpen = open === p.id;
        return (
          <div key={p.id} className="crm-site-row">
            <button type="button" className="head" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : p.id)}>
              <span><strong>{p.name}</strong><small>{p.leads ? <>{p.leads} {p.leads === 1 ? 'lead' : 'leads'}{p.lastAt && <>, last <span suppressHydrationWarning>{ago(p.lastAt)}</span> ago</>}</> : 'No leads yet'}</small></span>
              <Chip tone={s.tone}>{s.label}</Chip>
            </button>
            {s.attention && <p className="crm-warn">{s.attention}</p>}
            {isOpen && <Steps p={p} d={d} message={message(company, `${address}?key=${p.secret}`)} url={`${address}?key=${p.secret}`} busy={busy} run={run} refresh={refresh} refreshing={refreshing} onRemove={() => setGone(p)} onKey={() => setFresh(p)} />}
          </div>
        );
      })}
      {full ? (
        <p>Your plan includes {sitesText(d.limit)}. <a href="/manage/company/billing">Add more sites to your plan</a></p>
      ) : (
        <div><h3>Add a site</h3><div className="crm-picks">{free.map((s) => <button key={s.id} type="button" disabled={busy} onClick={() => void add(s.id)}>{s.name}</button>)}<button type="button" onClick={() => setOther('')}>Another site</button></div></div>
      )}
      <ConfirmDialog open={other !== null} title="Add another site" confirmLabel="Add site" confirmDisabled={busy || (other ?? '').trim().length < 2} onCancel={() => setOther(null)} onConfirm={() => void add('other', other ?? '')}>
        <Field label="Name of the site" help="Any site that can send leads to a CRM address"><input className="o-input" autoFocus maxLength={40} value={other ?? ''} onChange={(e) => setOther(e.target.value)} /></Field>
      </ConfirmDialog>
      <ConfirmDialog open={!!gone} title={`Remove ${gone?.name}?`} confirmLabel="Remove site" variant="danger" confirmDisabled={busy} onCancel={() => setGone(null)} onConfirm={async () => { if (await run(() => removePortalAction({ id: gone!.id }), 'Site removed')) setGone(null); }}><p>New enquiries from there stop coming in. Leads you already have stay.</p></ConfirmDialog>
      <ConfirmDialog open={!!fresh} title={`Make a new address for ${fresh?.name}?`} confirmLabel="Make new address" variant="danger" confirmDisabled={busy} onCancel={() => setFresh(null)} onConfirm={async () => { if (await run(() => newPortalKeyAction({ id: fresh!.id }), 'New address made. Send it to the site.')) setFresh(null); }}><p>The old address stops working at once. Leads stop until the site uses the new one.</p></ConfirmDialog>
    </section>
  );
}

const message = (company: string, url: string) => `Hello,

Please send the enquiries for our account, ${company}, to our CRM.

Address: ${url}
Method: POST, as JSON or form fields
Please include: name, phone, email, project name and message

Please send one test lead named "Test Lead" when it is ready.

Thank you,
${company}`;

function Steps({ p, d, message, url, busy, run, refresh, refreshing, onRemove, onKey }: { p: Site; d: PortalsPage; message: string; url: string; busy: boolean; run: ReturnType<typeof useRun>['run']; refresh: () => void; refreshing: boolean; onRemove: () => void; onKey: () => void }) {
  const listings = Object.entries(p.listings);
  const collect = PROPERTY_SITES.find((s) => s.id === p.site)?.collect;
  return (
    <div className="crm-steps-list">
      <div><h3>1. Send this to your account manager at {p.name}</h3><pre>{message}</pre><Copy label="Message" value={message} hide /><Copy label="Address" value={url} />
        <p className="muted">Anyone with this address can add leads, so share it only with the site.</p>
        {p.state !== 'connected' && <Button variant={p.askedAt ? undefined : 'primary'} disabled={busy} onClick={() => void run(() => askedPortalAction({ id: p.id }), 'Good. We will show when the first lead arrives.')}>{p.askedAt ? 'I have reminded them' : 'I have sent it'}</Button>}</div>
      <div><h3>2. Wait for the first lead</h3>
        <p>{p.state === 'connected' ? 'Leads are arriving.' : p.testedAt ? 'The test lead arrived and was read correctly. It is not saved in Leads.' : 'The site switches it on, which can take a few days. A test lead shows here and is not saved in Leads.'}</p>
        {p.state !== 'connected' && <Button size="small" disabled={refreshing} onClick={refresh}>{refreshing ? 'Checking…' : 'Check now'}</Button>}</div>
      <div><h3>3. Who gets these leads?</h3>
        <Field label={`Leads from ${p.name} go to`}><select className="o-select" disabled={busy} value={p.ownerId ?? ''} onChange={(e) => void run(() => portalOwnerAction({ id: p.id, ownerId: e.target.value }), 'Saved')}><option value="">The usual way (rules, then in turn)</option>{d.people.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field></div>
      <div><h3>4. Match their names to your projects</h3>
        {listings.length === 0 ? <p className="muted">When a lead names a project, it shows here. Names that are the same as yours match by themselves.</p> : listings.map(([name, id]) => (
          <div key={name} className="crm-match"><span>{name}{!id && <Chip tone="warn">Not matched</Chip>}</span><select className="o-select" aria-label={`Project for ${name}`} disabled={busy} value={id ?? ''} onChange={(e) => void run(() => matchListingAction({ id: p.id, listing: name, projectId: e.target.value }), 'Saved')}><option value="">Choose your project</option>{d.projects.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
        ))}</div>
      {collect && <p className="muted"><Chip>Coming soon</Chip> Lead extraction: the CRM collects leads from your {p.name} account by itself.</p>}
      <p className="muted">If {p.name} only gives you an Excel file, use Leads, Import file.</p>
      <div className="o-row crm-wrap"><Button size="small" onClick={onKey}>Make a new address</Button><Button size="small" onClick={onRemove}>Remove this site</Button></div>
    </div>
  );
}
