import Link from 'next/link';
import { cache, type ReactNode } from 'react';
import { findSecret } from '@orbit/core/aws';
import { query } from '@orbit/core/next';
import { Chip, ColumnChart, DownloadMenu, EmptyState, KpiStrip, Pager, TopBar, type KpiItem } from '@orbit/ui';
import { isBoss, sourcesIn, STAGES } from '../config';
import { admin, attendance, bookings, dashboard, leads, marketOf, notReady, NOT_READY, sellers, tasks, team, today, units, whatsapp } from '../server';
import { ConnectAdmin, ProjectsAdmin, SampleButtons, SettingsAdmin } from './AdminClients';
import { ChatView } from './ChatClients';
import { clock, date, day, plus, weekday } from './format';
import { ImportButton, LeadBoard, LeadTable, LeadView, NewLeadButton } from './LeadClients';
import { MarketProvider } from './market';
import { CancelBooking, PrintButton, StagesTable } from './MoneyClients';
import { AgendaView, TaskButton } from './TaskClients';
import { CheckIn, TargetRow } from './TeamClients';
import { DecideButtons, UnitsView } from './UnitClients';

type SearchParams = Record<string, string | string[] | undefined>;
type Screen = (props: { searchParams: SearchParams }) => Promise<ReactNode>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const BASE = '/estatedesk';

/** The signed-in company's country, read once per page. */
const myMarket = cache(() => query((tx, ctx) => marketOf(tx, ctx.companyId)));

async function Page({ crumb, title, lead, actions, download, children }: { crumb: string; title?: string; lead?: string; actions?: ReactNode; download?: string; children: ReactNode }) {
  return (
    <MarketProvider id={(await myMarket()).id}>
      <TopBar crumbs={['CRM', crumb]}>{download && <DownloadMenu kind={download} />}</TopBar>
      <div className="o-page crm">
        {title && <div className="o-page-head"><div><h1>{title}</h1>{lead && <p>{lead}</p>}</div>{actions && <div className="o-row crm-wrap">{actions}</div>}</div>}
        {children}
      </div>
    </MarketProvider>
  );
}
/** Before migration 0052 every CRM page says it is not ready yet, instead of failing. */
const screen = (render: (sp: SearchParams) => Promise<ReactNode>): Screen => async ({ searchParams }) => {
  try {
    return await render(searchParams);
  } catch (err) {
    if (notReady(err)) return <Page crumb="CRM"><EmptyState title={NOT_READY} /></Page>;
    throw err;
  }
};
const missing = (crumb: string, what: string, href: string) => <Page crumb={crumb}><div className="o-panel"><EmptyState title={what}><Link href={href}>Go back</Link></EmptyState></div></Page>;

const Dashboard = screen(async () => {
  const { inr, short } = await myMarket();
  const d = await query((tx, ctx) => dashboard.overview(tx, ctx));
  const { sales: s, money: m } = d;
  const first = d.name.split(' ')[0];
  const alerts = [
    s && s.waiting > 0 && { n: s.waiting, text: s.waiting === 1 ? 'new lead not contacted for over a day' : 'new leads not contacted for over a day', href: `${BASE}/leads?stage=new` },
    s && s.overdueTasks > 0 && { n: s.overdueTasks, text: s.overdueTasks === 1 ? 'of your follow-ups is overdue' : 'of your follow-ups are overdue', href: `${BASE}/calendar` },
    s && s.unread > 0 && { n: s.unread, text: s.unread === 1 ? 'buyer wrote on WhatsApp' : 'buyers wrote on WhatsApp', href: `${BASE}/whatsapp` },
    d.discounts > 0 && { n: d.discounts, text: d.discounts === 1 ? 'discount request waits for you' : 'discount requests wait for you', href: `${BASE}/approvals` },
    s && s.nobody > 0 && { n: s.nobody, text: s.nobody === 1 ? 'open lead belongs to nobody' : 'open leads belong to nobody', href: `${BASE}/leads?owner=none` },
    m && m.late.length > 0 && { n: m.late.length, text: `${m.late.length === 1 ? 'booking has' : 'bookings have'} overdue payments, ${short(m.overdue)} in all`, href: `${BASE}/bookings` },
    d.sites.length > 0 && { n: d.sites.length, text: d.sites.length === 1 ? 'property site is not sending leads' : 'property sites are not sending leads', href: `${BASE}/admin/connect` },
  ].filter((x) => !!x);
  const kpis: KpiItem[] = [
    ...(s ? [
      { value: String(s.fresh), label: 'New leads this month', icon: 'user' as const, href: `${BASE}/leads` },
      { value: String(s.open), label: 'Open leads', icon: 'inbox' as const, href: `${BASE}/leads` },
      { value: String(s.visits), label: 'Site visits in 7 days', icon: 'calendar' as const, href: `${BASE}/calendar` },
    ] : []),
    ...(d.units ? [{ value: String(d.units.available), label: 'Units available', hint: `of ${d.units.total}`, icon: 'building' as const, href: `${BASE}/units` }] : []),
    ...(m ? [
      { value: String(m.bookings), label: 'Booked this month', hint: m.value ? short(m.value) : undefined, icon: 'check' as const, href: `${BASE}/bookings` },
      ...(s ? [] : [{ value: short(m.paid), label: 'Received so far', icon: 'receipt' as const, href: `${BASE}/bookings` }]),
      { value: short(m.overdue), label: 'Overdue payments', icon: 'clock' as const, tone: m.overdue ? ('bad' as const) : undefined, href: `${BASE}/bookings` },
    ] : []),
  ];
  const top = Math.max(1, ...(s?.funnel.map((f) => f.n) ?? [1]));
  return (
    <Page crumb="Dashboard" title={`Hello, ${first}`} actions={d.setup && <SampleButtons has={d.setup.sample} empty={d.setup.empty} />}>
      {kpis.length > 0 ? <KpiStrip items={kpis} /> : <div className="o-panel"><EmptyState title="Your work is under Check-in"><Link href={`${BASE}/attendance`}>Open Check-in</Link></EmptyState></div>}
      {alerts.length > 0 && <section className="o-panel crm-alerts"><h2>Needs attention</h2><ul>{alerts.map((a) => <li key={a.text}><Link href={a.href}><strong>{a.n}</strong> {a.text}</Link></li>)}</ul></section>}
      {d.setup && !d.setup.done && (
        <section className="o-panel crm-setup"><h2>Set up your CRM</h2><ol>{d.setup.steps.map((x) => <li key={x.label} className={x.done ? 'done' : undefined}>{x.done ? <span>{x.label}</span> : <Link href={x.href}>{x.label}</Link>}</li>)}</ol></section>
      )}
      {s && (
        <div className="crm-two">
          <section className="o-panel"><h2>Pipeline</h2><div className="crm-funnel">{s.funnel.map((f) => <Link key={f.id} href={`${BASE}/leads?stage=${f.id}`}><span>{f.label}</span><i style={{ width: `${(f.n / top) * 100}%` }} /><strong>{f.n}</strong></Link>)}</div></section>
          <section className="o-panel"><h2>Leads per day</h2><ColumnChart height={170} points={s.days.map((x) => ({ label: String(Number(x.day.slice(8))), values: [x.n] }))} series={[{ name: 'New leads, last 14 days', color: '#0f5c50' }]} /></section>
          <section className="o-panel"><h2>Where buyers come from</h2>{s.sources.length ? <table className="o-table crm-tight"><thead><tr><th>Source, last 90 days</th><th className="num">Leads</th><th className="num">Booked</th></tr></thead><tbody>{s.sources.map((x) => <tr key={x.source}><td><Link href={`${BASE}/leads?source=${encodeURIComponent(x.source)}`}>{x.source}</Link></td><td className="num">{x.n}</td><td className="num">{x.booked}</td></tr>)}</tbody></table> : <p className="muted">No leads yet.</p>}</section>
          {d.crew ? <section className="o-panel"><h2>Sales team</h2>{d.crew.length ? <table className="o-table crm-tight"><thead><tr><th>Name</th><th className="num">Open</th><th className="num">Booked</th></tr></thead><tbody>{d.crew.map((p) => <tr key={p.id}><td><Link href={`${BASE}/leads?owner=${p.id}`}>{p.name}</Link></td><td className="num">{p.open}</td><td className="num">{p.booked}</td></tr>)}</tbody></table> : <p className="muted">Nobody in the sales team yet.</p>}</section>
            : d.units && <section className="o-panel"><h2>Units</h2><p className="crm-huge">{d.units.available}</p><p className="muted">of {d.units.total} available, {d.units.held} on hold, {d.units.booked} booked. <Link href={`${BASE}/units`}>See units</Link></p></section>}
        </div>
      )}
      {m && !s && m.late.length > 0 && <section className="o-panel"><h2>Overdue payments</h2>{m.late.map((l) => <div key={l.id} className="crm-task"><div><strong>{l.buyer}</strong><small>{l.number}</small></div><Link href={`${BASE}/bookings/view?id=${l.id}`}>{inr(l.amount)}</Link></div>)}</section>}
    </Page>
  );
});

const Leads = screen(async (sp) => {
  const { id: market } = await myMarket();
  const f = { q: one(sp.q), stage: one(sp.stage), source: one(sp.source), owner: one(sp.owner), page: Number(one(sp.page)) || 1 };
  const asBoard = one(sp.view) === 'board';
  const d = await query(async (tx, ctx) => {
    const r = await leads.list(tx, ctx, f);
    return { ...r, tz: ctx.timezone, columns: asBoard ? await leads.board(tx, ctx, f) : null, projects: (await units.projects(tx, ctx)).filter((p) => p.active).map((p) => ({ id: p.id, name: p.name })), people: isBoss(r.me) ? sellers(await team(tx, ctx)).map((p) => ({ id: p.id, name: p.name })) : null };
  });
  const keep = { q: f.q, stage: f.stage, source: f.source, owner: f.owner };
  const link = (view?: string) => `?${new URLSearchParams(Object.entries({ ...keep, view }).filter((e): e is [string, string] => !!e[1]))}`;
  return (
    <Page crumb="Leads" download="crm-leads" title="Leads" lead={`${d.total} ${d.total === 1 ? 'buyer' : 'buyers'}${f.q || f.stage || f.source || f.owner ? ' match' : ''}`} actions={<>{d.people && <ImportButton people={d.people} />}<NewLeadButton projects={d.projects} people={d.people} /></>}>
      <form className="crm-filters" method="get">
        {asBoard && <input type="hidden" name="view" value="board" />}
        <input className="o-input" type="search" name="q" placeholder="Name, phone or project" aria-label="Search leads" defaultValue={f.q} />
        {!asBoard && <select className="o-select" name="stage" aria-label="Stage" defaultValue={f.stage ?? ''}><option value="">All stages</option>{STAGES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>}
        <select className="o-select" name="source" aria-label="Source" defaultValue={f.source ?? ''}><option value="">All sources</option>{[...new Set([...(f.source ? [f.source] : []), ...sourcesIn(market)])].map((s) => <option key={s}>{s}</option>)}</select>
        {d.people && <select className="o-select" name="owner" aria-label="With" defaultValue={f.owner ?? ''}><option value="">Everyone</option><option value="none">Nobody</option>{d.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
        <button className="o-btn" type="submit">Show</button>
        <span className="o-seg crm-view"><Link href={link()} aria-current={asBoard ? undefined : 'page'}>List</Link><Link href={link('board')} aria-current={asBoard ? 'page' : undefined}>Board</Link></span>
      </form>
      {d.columns ? <LeadBoard columns={d.columns} /> : <><LeadTable rows={d.rows} people={d.people} tz={d.tz} /><Pager page={d.page} pages={Math.ceil(d.total / leads.PAGE_SIZE)} total={d.total} params={keep} label="leads" /></>}
    </Page>
  );
});

const Lead = screen(async (sp) => {
  const d = await query(async (tx, ctx) => {
    const x = await leads.detail(tx, ctx, one(sp.id) ?? '');
    return x && { x, tz: ctx.timezone, today: today(ctx), projects: (await units.projects(tx, ctx)).map((p) => ({ id: p.id, name: p.name })), people: isBoss(x.me) ? sellers(await team(tx, ctx)).map((p) => ({ id: p.id, name: p.name })) : null, templates: (await whatsapp.templates(tx, ctx)).map((t) => ({ id: t.id, name: t.name })) };
  });
  if (!d) return missing('Lead', 'This lead is not in your list', `${BASE}/leads`);
  return <Page crumb={d.x.lead.name}><LeadView d={d.x} projects={d.projects} people={d.people} templates={d.templates} tz={d.tz} today={d.today} /></Page>;
});

const Units = screen(async (sp) => {
  const d = await query(async (tx, ctx) => ({ b: await units.board(tx, ctx, one(sp.project)), buyers: await leads.pickList(tx, ctx), tz: ctx.timezone, company: ctx.companyName }));
  const p = d.b.project;
  return (
    <Page crumb="Units" title={p?.name ?? 'Units'} lead={p ? [p.location, p.possession ? `ready ${p.possession}` : null].filter(Boolean).join(', ') : undefined} actions={d.b.projects.length > 1 && <span className="o-seg crm-view">{d.b.projects.map((x) => <Link key={x.id} href={`?project=${x.id}${one(sp.lead) ? `&lead=${one(sp.lead)}` : ''}`} aria-current={x.id === p?.id ? 'page' : undefined}>{x.name}</Link>)}</span>}>
      <UnitsView key={p?.id} d={d.b} buyers={d.buyers} leadId={one(sp.lead)} unitId={one(sp.unit)} tz={d.tz} company={d.company} />
    </Page>
  );
});

const Calendar = screen(async (sp) => {
  const all = one(sp.all) === '1';
  const d = await query(async (tx, ctx) => ({ a: await tasks.agenda(tx, ctx, all), buyers: await leads.pickList(tx, ctx), tz: ctx.timezone, people: sellers(await team(tx, ctx)).map((p) => ({ id: p.id, name: p.name })) }));
  const boss = isBoss(d.a.me);
  return (
    <Page crumb="Follow-ups" title="Follow-ups and visits" actions={<>{boss && <span className="o-seg crm-view"><Link href="?" aria-current={d.a.all ? undefined : 'page'}>Mine</Link><Link href="?all=1" aria-current={d.a.all ? 'page' : undefined}>Everyone</Link></span>}<TaskButton primary today={d.a.today} buyers={d.buyers} people={boss ? d.people : null} /></>}>
      <AgendaView d={d.a} tz={d.tz} />
    </Page>
  );
});

const WhatsApp = screen(async (sp) => {
  const d = await query(async (tx, ctx) => ({ i: await whatsapp.inbox(tx, ctx, one(sp.lead)), tz: ctx.timezone }));
  return <Page crumb="WhatsApp" title="WhatsApp">{!d.i.connected && <div className="o-banner info">Messages open in your own WhatsApp for now. To send and receive here, the CRM admin connects a WhatsApp Business number under Connect lead sources.</div>}<ChatView d={d.i} tz={d.tz} /></Page>;
});

const Approvals = screen(async () => {
  const { inr } = await myMarket();
  const d = await query(async (tx, ctx) => ({ l: await units.discountList(tx, ctx), tz: ctx.timezone }));
  const boss = isBoss(d.l.me);
  return (
    <Page crumb="Discount requests" title="Discount requests" lead={boss ? 'Your team asks here before offering more than their limit.' : 'What you asked for, and the answers.'}>
      {!d.l.rows.length ? <div className="o-panel"><EmptyState title="No requests">Ask for a discount from a unit’s price sheet.</EmptyState></div> : (
        <div className="o-panel flush"><div className="o-scroll"><table className="o-table"><thead><tr><th>Buyer</th><th>Unit</th><th className="num">Discount</th><th>Reason</th><th>Asked by</th><th>Answer</th></tr></thead>
          <tbody>{d.l.rows.map((r) => <tr key={r.id}><td><Link href={`${BASE}/leads/view?id=${r.leadId}`}>{r.lead}</Link></td><td>{r.unitNo}<div className="sub">{r.project}</div></td><td className="num"><strong>{r.pct}%</strong><div className="sub">{inr(r.value)}</div></td><td>{r.reason ?? '–'}</td><td>{r.by}<div className="sub">{date(r.at, d.tz)}</div></td><td>{r.status === 'pending' ? (boss ? <DecideButtons id={r.id} /> : <Chip tone="warn">Waiting</Chip>) : <><Chip tone={r.status === 'approved' ? 'ok' : 'bad'}>{r.status === 'approved' ? 'Approved' : 'Not approved'}</Chip><div className="sub">{r.decidedBy}</div></>}</td></tr>)}</tbody></table></div></div>
      )}
    </Page>
  );
});

const Bookings = screen(async () => {
  const { inr, short, tax } = await myMarket();
  const d = await query(async (tx, ctx) => ({ l: await bookings.list(tx, ctx), tz: ctx.timezone }));
  const live = d.l.rows.filter((r) => r.status === 'active');
  const sum = (k: 'agreementValue' | 'paid' | 'due' | 'overdue') => live.reduce((t, r) => t + r[k], 0);
  return (
    <Page crumb="Bookings" download="crm-bookings" title="Bookings and payments">
      <KpiStrip items={[{ value: String(live.length), label: 'Bookings', icon: 'check', hint: short(sum('agreementValue')) }, { value: short(sum('paid')), label: 'Received', icon: 'receipt' }, { value: short(sum('due')), label: 'Invoiced, not paid', icon: 'file' }, { value: short(sum('overdue')), label: 'Overdue', icon: 'clock', tone: sum('overdue') ? 'bad' : undefined }]} />
      {!d.l.rows.length ? <div className="o-panel"><EmptyState title="No bookings yet">A manager books a unit from the Units page.</EmptyState></div> : (
        <div className="o-panel flush"><div className="o-scroll"><table className="o-table"><thead><tr><th>Buyer</th><th>Unit</th><th>Booked</th><th className="num">Value{tax === 'GST' ? ' with GST' : ''}</th><th className="num">Received</th><th>Payments</th></tr></thead>
          <tbody>{d.l.rows.map((r) => <tr key={r.id}><td><Link href={`${BASE}/bookings/view?id=${r.id}`}><strong>{r.buyer}</strong></Link><div className="sub">{r.number}</div></td><td>{r.unitNo}<div className="sub">{r.project}</div></td><td className="nw">{date(r.bookedAt, d.tz)}</td><td className="num nw">{inr(r.total)}</td><td className="num nw">{inr(r.paid)}</td><td>{r.status === 'cancelled' ? <Chip>Cancelled</Chip> : r.overdue ? <Chip tone="bad">{short(r.overdue)} overdue</Chip> : r.due ? <Chip tone="steel">{short(r.due)} due</Chip> : <Chip tone="ok">Up to date</Chip>}</td></tr>)}</tbody></table></div></div>
      )}
    </Page>
  );
});

const Booking = screen(async (sp) => {
  const { inr, count, tax, duty } = await myMarket();
  const d = await query(async (tx, ctx) => ({ x: await bookings.detail(tx, ctx, one(sp.id) ?? ''), tz: ctx.timezone, today: today(ctx) }));
  if (!d.x) return missing('Booking', 'Booking not found', `${BASE}/bookings`);
  const { booking: b } = d.x;
  const name = (id: string) => b.stages.find((s) => s.id === id)?.name;
  return (
    <Page crumb={b.number} title={`${b.buyer}, ${b.unitNo}`} lead={`${b.project}. ${b.type}, ${count(b.area)} sq ft. Booked ${date(b.bookedAt, d.tz)} by ${d.x.bookedBy}.`} actions={d.x.me !== 'accounts' && <Link className="o-btn" href={`${BASE}/leads/view?id=${b.leadId}`}>Open lead</Link>}>
      {b.status === 'cancelled' && <div className="o-banner bad"><strong>Cancelled.</strong> {b.cancelReason}</div>}
      <KpiStrip items={[{ value: inr(b.agreementValue), icon: 'receipt', label: 'Agreement value', hint: b.discountPct ? `${b.discountPct}% discount` : undefined }, { value: inr(b.gst), label: tax, icon: 'file' }, { value: inr(b.paid), icon: 'receipt', label: 'Received' }, { value: inr(Math.max(0, b.total - b.paid)), icon: 'receipt', label: 'Still to come' }]} />
      <StagesTable d={d.x} today={d.today} />
      {d.x.receipts.length > 0 && <section className="o-panel"><h2>Payments received</h2>{d.x.receipts.map((r) => <div key={r.id} className="crm-task"><div><strong>{inr(r.amount)}</strong><small>{day(r.receivedOn)}, {r.mode}{r.reference ? `, ${r.reference}` : ''}</small></div><span className="muted">{name(r.milestoneId)}</span></div>)}</section>}
      <p className="muted">{duty} {inr(b.stamp)}{b.registration > 0 && ` and registration ${inr(b.registration)}`} {b.registration > 0 ? 'are' : 'is'} paid to the government at registration, so not included in these stages.</p>
      <CancelBooking d={d.x} />
    </Page>
  );
});

const Invoice = screen(async (sp) => {
  const { inr, count, tax, taxId } = await myMarket();
  const d = await query(async (tx, ctx) => bookings.detail(tx, ctx, one(sp.booking) ?? ''));
  const s = d?.booking.stages.find((x) => x.id === one(sp.stage) && x.invoiceNo);
  if (!d || !s) return missing('Invoice', 'Invoice not found', `${BASE}/bookings`);
  const b = d.booking;
  return (
    <Page crumb={s.invoiceNo!}>
      <div><PrintButton /></div>
      <article className="o-panel crm-invoice crm-print">
        <header><div><h1>{d.seller.name}</h1><p>{d.seller.address}</p>{d.seller.gstin && <p>{taxId} {d.seller.gstin}</p>}</div><div><h2>Invoice</h2><p><strong>{s.invoiceNo}</strong></p><p>Date {s.invoicedOn && day(s.invoicedOn)}</p><p>Pay by {s.dueOn && day(s.dueOn)}</p></div></header>
        {b.status === 'cancelled' && <p className="crm-late">Booking cancelled</p>}
        <section><div><small>Bill to</small><p><strong>{b.buyer}</strong><br />{b.buyerPhone}{b.buyerEmail ? <><br />{b.buyerEmail}</> : null}</p></div><div><small>For</small><p><strong>{b.unitNo}, {b.project}</strong><br />{b.type}, {count(b.area)} sq ft{b.location ? <><br />{b.location}</> : null}{b.reraNo ? <><br />RERA {b.reraNo}</> : null}<br />Booking {b.number}</p></div></section>
        <table><thead><tr><th>Payment stage</th><th className="num">Amount</th></tr></thead><tbody><tr><td>{s.name}, {s.pct}% of the agreement value of {inr(b.agreementValue)}</td><td className="num">{inr(s.taxable)}</td></tr><tr><td>{tax}</td><td className="num">{inr(s.gst)}</td></tr><tr className="total"><td>Total</td><td className="num">{inr(s.amount)}</td></tr>{s.paid > 0 && <><tr><td>Received</td><td className="num">−{inr(s.paid)}</td></tr><tr className="total"><td>Balance</td><td className="num">{inr(s.left)}</td></tr></>}</tbody></table>
      </article>
    </Page>
  );
});

const Attendance = screen(async (sp) => {
  const d = await query(async (tx, ctx) => ({ a: await attendance.overview(tx, ctx, one(sp.day)), tz: ctx.timezone }));
  const { a } = d;
  const place = (r: NonNullable<typeof a.today>) => (r.place === 'onsite' ? <Chip tone="ok">{r.siteName}</Chip> : r.place === 'away' ? <Chip tone="warn">{r.distanceM! >= 1000 ? `${(r.distanceM! / 1000).toFixed(1)} km` : `${r.distanceM} m`} from {r.siteName}</Chip> : <Chip>{r.lat === null ? 'Location was off' : 'No office set'}</Chip>);
  const map = (r: NonNullable<typeof a.today>) => r.lat !== null && <a href={`https://www.google.com/maps?q=${r.lat},${r.lng}`} target="_blank" rel="noreferrer">Map</a>;
  const here = a.people?.filter((p) => p.row).length ?? 0;
  return (
    <Page crumb="Check-in" download="crm-checkins" title="Check-in">
      <CheckIn d={a} tz={d.tz} />
      {a.people && (
        <section className="o-stack"><div className="o-page-head"><div><h2>{a.day === a.now ? 'Today' : `${weekday(a.day)}, ${day(a.day)}`}</h2><p>{here} of {a.people.length} checked in, {a.people.filter((p) => p.row?.late).length} late</p></div><div className="o-row"><Link className="o-btn small" href={`?day=${plus(a.day, -1)}`}>Day before</Link>{a.day < a.now && <Link className="o-btn small" href={`?day=${plus(a.day, 1)}`}>Day after</Link>}</div></div>
          <div className="crm-faces">{a.people.map((p) => (
            <article key={p.id} className={`o-panel${p.row ? '' : ' none'}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {p.row?.selfie ? <a href={`/api/crm/selfie/${p.row.id}`} target="_blank" rel="noreferrer"><img src={`/api/crm/selfie/${p.row.id}`} alt={`Selfie of ${p.name} at check-in`} width={72} height={72} loading="lazy" /></a> : <span className="crm-noface" aria-hidden>{p.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}</span>}
              <div><strong>{p.name}</strong>{p.row ? <><p>{clock(p.row.inAt, d.tz)}{p.row.outAt ? ` to ${clock(p.row.outAt, d.tz)}` : ''} {p.row.late && <span className="crm-late">Late</span>}</p><p>{place(p.row)} {map(p.row)}</p></> : <p className="muted">Not checked in</p>}</div>
            </article>))}</div></section>
      )}
      <section className="o-panel flush"><div className="o-scroll"><table className="o-table"><thead><tr><th>My days this month</th><th>In</th><th>Out</th><th>Where</th></tr></thead><tbody>{a.mine.map((r) => <tr key={r.id}><td>{weekday(r.day)}, {day(r.day)}</td><td className="nw">{clock(r.inAt, d.tz)} {r.late && <span className="crm-late">Late</span>}</td><td className="nw">{r.outAt ? clock(r.outAt, d.tz) : '–'}</td><td>{place(r)}</td></tr>)}{!a.mine.length && <tr><td colSpan={4} className="muted">No check-ins this month yet.</td></tr>}</tbody></table></div></section>
    </Page>
  );
});

const Targets = screen(async (sp) => {
  const { short } = await myMarket();
  const d = await query((tx, ctx) => admin.targets(tx, ctx, one(sp.month)));
  const [y, m] = d.month.split('-').map(Number);
  const move = (n: number) => new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
  const bar = (got: number, goal: number) => <div className="crm-bar"><strong>{got}</strong>{goal > 0 && <><i><b style={{ width: `${Math.min(100, (got / goal) * 100)}%` }} /></i><small>{Math.round((got / goal) * 100)}%</small></>}</div>;
  return (
    <Page crumb="Targets" title={`Targets, ${new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}`} lead={d.canSet ? 'Type a target; it saves when you leave the box.' : undefined} actions={<><Link className="o-btn small" href={`?month=${move(-1)}`}>Month before</Link><Link className="o-btn small" href={`?month=${move(1)}`}>Month after</Link></>}>
      <div className="o-panel flush"><div className="o-scroll"><table className="o-table"><thead><tr><th>Name</th><th>Bookings</th><th>Site visits done</th><th className="num">Sold</th><th className="num">Booking target</th><th className="num">Visit target</th></tr></thead>
        <tbody>{d.rows.map((r) => <tr key={r.id}><td><strong>{r.name}</strong></td><td>{bar(r.sold, r.bookings)}</td><td>{bar(r.visited, r.visits)}</td><td className="num nw">{r.value ? short(r.value) : '–'}</td><TargetRow key={`${d.month}${r.bookings}${r.visits}`} row={r} month={d.month} canSet={d.canSet} /></tr>)}</tbody></table></div></div>
    </Page>
  );
});

const Projects = screen(async () => {
  const d = await query(async (tx, ctx) => {
    const s = await units.stock(tx, ctx);
    return (await units.projects(tx, ctx)).map((p) => ({ ...p, units: s.get(p.id)?.total ?? 0, available: s.get(p.id)?.available ?? 0, booked: s.get(p.id)?.booked ?? 0 }));
  });
  return <Page crumb="Projects" title="Projects and price list" lead="Add a project, set its rate, then add its units tower by tower."><ProjectsAdmin projects={d} /></Page>;
});
const Connect = screen(async () => {
  const d = await query((tx, ctx) => admin.connectPage(tx, ctx));
  const origin = (process.env.APP_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  return <Page crumb="Connect" title="Connect lead sources" lead="Follow the steps once, and buyers from there land in Leads by themselves."><ConnectAdmin d={d} origin={origin} serverReady={!!(await findSecret('accountingTokenKey'))} /></Page>;
});
const Settings = screen(async () => {
  const d = await query((tx, ctx) => admin.settingsPage(tx, ctx));
  return <Page crumb="Settings" title="CRM settings"><SettingsAdmin d={d} /></Page>;
});

export const crmRoutes: Record<string, Screen> = {
  '': Dashboard, leads: Leads, 'leads/view': Lead, units: Units, calendar: Calendar, whatsapp: WhatsApp, approvals: Approvals, bookings: Bookings, 'bookings/view': Booking, 'bookings/invoice': Invoice, attendance: Attendance, targets: Targets,
  'admin/projects': Projects, 'admin/connect': Connect, 'admin/settings': Settings,
};
