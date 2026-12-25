import { eq } from 'drizzle-orm';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { getDb } from '@orbit/core/next';
import { companies, withTenant } from '@orbit/db';
import { marketFor } from '@orbit/portal-crm/market';
import { platform } from '@orbit/portal-crm/server';
import { StatusChip } from '@orbit/ui';
import { enterCrmCompanyAction } from '@/support-actions';
import { setPortalEnabledAction } from '../../../actions';
import { BillingPanel } from '../../../companies/[id]/BillingPanel';
import { AdminsPanel, LanguagesPanel, loadLanguages, PeoplePanel, StagePanel, StatusButtons, TypePanel } from '../../../companies/panels';
import { companyStatusChip, fmtDate, loadMemberPortals, loadPeople, loadPortals, requireSuperAdminPage } from '../../../data';
import { GoTo } from '../../../GoTo';
import { crmCompanyIds, doneSteps, loadCrmClient } from '../../data';
import { OptionsForm } from '../../OptionsForm';
import { PlanForm } from '../../PlanForm';
import { WhatsAppPanel } from '../../WhatsAppPanel';
import { AddSite, SampleButton } from '../../SitesPanel';

type Search = { added?: string; adminAdded?: string; adminError?: string; freeError?: string; supportError?: string };

/** Super Admin > CRM > one client: how far the set-up is, and everything SteelConnect360 can set for them. */
export default async function CrmCompany({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const me = await requireSuperAdminPage();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const db = await getDb();
  const [c] = await db.select().from(companies).where(eq(companies.id, id.data));
  if (!c) notFound();
  if (!(await crmCompanyIds([c.id], me.userId)).has(c.id)) return <GoTo href={`/super-admin/companies/${c.id}`} />;
  const sp = await searchParams;
  const r = await loadCrmClient(c, me.userId);
  const options = await withTenant(db, { companyId: c.id, userId: me.userId }, (tx) => platform.platformSettings(tx, c.id));
  const wa = await withTenant(db, { companyId: c.id, userId: me.userId }, (tx) => platform.platformWhatsApp(tx, c.id));
  const people = await loadPeople(c.id, me.userId);
  const portals = (await loadPortals(c.id, me.userId)).filter((p) => p.id === 'estatedesk' || p.state !== 'none');
  const memberPortals = await loadMemberPortals(c.id, me.userId, people.map((p) => p.id));
  const languages = await loadLanguages(c.id, me.userId);
  const market = marketFor(r.billing.settings.currency).id;
  const admins = people.filter((p) => p.role === 'company_admin');
  const canEnter = c.status === 'active' && admins.some((a) => a.status === 'active');
  const help = { project: '/estatedesk/admin/projects', team: '/manage/company/people', leads: '/estatedesk/admin/connect' } as const;
  const others = portals.filter((p) => p.id !== 'estatedesk' && p.state === 'on');

  return (
    <>
      <header className="o-top">
        <span className="faint">
          <Link href="/super-admin/crm/companies">CRM companies</Link> /
        </span>
        <strong style={{ flex: 1 }}>{c.name}</strong>
        <form className="o-row">
          <StatusButtons c={c} canEnter={canEnter} />
        </form>
      </header>
      <div className="o-page">
        {sp.added === '1' && <div className="o-banner ok">{c.name} is ready. {admins.map((a) => `${a.name} (${a.email})`).join(' and ')} can sign in now at /crm.</div>}
        {sp.supportError && <div className="o-banner bad" role="alert">This company cannot be opened yet. Approve it, or add an active admin first.</div>}
        {c.status === 'suspended' && <div className="o-banner bad">This company is blocked. Its people cannot sign in.</div>}
        {c.status === 'pending' && <div className="o-banner">Waiting for your approval. Approving starts the free trial.</div>}
        {!r.on && c.status === 'active' && (
          <form className="o-banner bad o-row" style={{ justifyContent: 'space-between' }}>
            The CRM is switched off for this company.
            <button className="o-btn small ok" formAction={setPortalEnabledAction.bind(null, c.id, 'estatedesk', true)}>Switch on</button>
          </form>
        )}

        <div className="o-split">
          <div className="o-stack" style={{ gap: 16 }}>
            <section className="o-panel">
              <div className="o-panel-head">
                <h2>Set-up</h2>
                <span className="sa-progress">
                  <progress max={r.steps.length} value={doneSteps(r)} aria-label="Set-up" />
                  {doneSteps(r)} of {r.steps.length}
                </span>
              </div>
              <ol className="sa-steps">
                {r.steps.map((s) => (
                  <li key={s.id} className={s.done ? 'done' : undefined}>
                    <i aria-hidden>{s.done ? '✓' : ''}</i>
                    <span>{s.label}<span className="sa-hidden">{s.done ? ', done' : ', to do'}</span>{!s.done && <small>{s.help}</small>}</span>
                    {!s.done && canEnter && s.id in help && (
                      <form action={enterCrmCompanyAction.bind(null, c.id, help[s.id as keyof typeof help])}>
                        <button className="o-btn small">Do it for them</button>
                      </form>
                    )}
                  </li>
                ))}
              </ol>
              {!r.usage.started && options && <div style={{ marginTop: 10 }}><SampleButton companyId={c.id} /></div>}
            </section>

            <section className="o-panel" id="plan">
              <div className="o-panel-head"><h2>Plan and price</h2></div>
              <PlanForm key={JSON.stringify(r.plan)} companyId={c.id} p={r.plan} />
            </section>

            <section className="o-panel" id="sites">
              <div className="o-panel-head">
                <h2>Property sites</h2>
                <span className="o-chip">{r.usage.sites.length} of {r.plan.sites ?? 'all'}</span>
              </div>
              {r.usage.sites.map((s) => (
                <div key={s.id} className="crm-task">
                  <div>
                    <strong>{s.name}</strong>
                    <small>{s.attention ?? (s.leads ? `${s.leads} ${s.leads === 1 ? 'lead' : 'leads'}, last on ${fmtDate(s.lastAt!)}` : 'No leads yet')}</small>
                  </div>
                  <span className={`o-chip ${s.tone}`}>{s.label}</span>
                </div>
              ))}
              {r.usage.sites.length === 0 && <p className="muted" style={{ marginTop: 0 }}>None added yet.</p>}
              <div className="o-row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 10, justifyContent: 'space-between' }}>
                <AddSite companyId={c.id} market={market} have={r.usage.sites.map((s) => s.site)} limit={r.plan.sites} />
                {canEnter && (
                  <form action={enterCrmCompanyAction.bind(null, c.id, '/estatedesk/admin/connect')}>
                    <button className="o-btn small">Open connection steps</button>
                  </form>
                )}
              </div>
            </section>

            {options && (
              <section className="o-panel" id="options">
                <div className="o-panel-head"><h2>Set-up options</h2></div>
                <OptionsForm key={JSON.stringify(options)} companyId={c.id} market={market} s={options} />
              </section>
            )}
            <PeoplePanel c={c} base={`/super-admin/crm/companies/${c.id}`} people={people} portals={portals} rows={memberPortals} />
          </div>

          <div className="o-stack" style={{ gap: 16 }}>
            <section className="o-panel">
              <div className="o-panel-head"><h2>Details</h2></div>
              <dl className="o-dl two">
                {([
                  ['Status', <StatusChip key="s" status={companyStatusChip(c.status)} />],
                  ['Registered', fmtDate(c.createdAt)],
                  ['Email domain', c.emailDomains.join(', ') || '-'],
                  ['Time zone', c.timezone],
                  ['Leads, last 30 days', r.usage.recent],
                  ['Last lead', r.usage.lastLead ? fmtDate(r.usage.lastLead) : '-'],
                ] as const).map(([k, v]) => (
                  <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
                ))}
              </dl>
            </section>
            {r.requests.length > 0 && (
              <section className="o-panel">
                <div className="o-panel-head"><h2>What they asked for</h2></div>
                {r.requests.map((x) => (
                  <div key={x.id} className="crm-task">
                    <div><Link href={`/super-admin/custom/${c.id}/${x.id}`}><strong>{x.title}</strong></Link><small>{fmtDate(x.createdAt)}</small></div>
                  </div>
                ))}
              </section>
            )}
            {wa && (
              <section className="o-panel" id="whatsapp">
                <div className="o-panel-head"><h2>WhatsApp</h2>{wa.connected && <span className="o-chip ok">Connected</span>}</div>
                <WhatsAppPanel key={JSON.stringify(wa)} companyId={c.id} w={wa} />
              </section>
            )}
            <BillingPanel companyId={c.id} b={r.billing} error={sp.freeError} crm />
            <AdminsPanel c={c} admins={admins} added={sp.adminAdded === '1'} error={sp.adminError} />
            <StagePanel c={c} />
            <LanguagesPanel c={c} l={languages} />
            <TypePanel c={c} industry="realestate" />
            {r.on && (
              <form className="o-panel">
                <div className="o-panel-head"><h2>Switch the CRM off</h2></div>
                <p className="muted" style={{ marginTop: 0, fontSize: 12.5 }}>People can no longer open it and new leads are not taken. Nothing is deleted.{others.length > 0 && ` They also use: ${others.map((p) => p.name).join(', ')}.`}</p>
                <button className="o-btn small danger" formAction={setPortalEnabledAction.bind(null, c.id, 'estatedesk', false)}>Switch off</button>
              </form>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
