import { eq } from 'drizzle-orm';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { companyIndustry, INDUSTRIES } from '@orbit/core';
import { getDb } from '@orbit/core/next';
import { companies, companyPortals, withTenant, workflowDefinitions } from '@orbit/db';
import { StatusChip } from '@orbit/ui';
import { setPortalEnabledAction } from '../../actions';
import { ROLE_LABEL, companyStatusChip, fmtDate, loadMemberPortals, loadPeople, loadPortals, requireSuperAdminPage } from '../../data';
import { loadCompanyBilling } from '../../billing-data';
import { AdminsPanel, LanguagesPanel, loadLanguages, PeoplePanel, StagePanel, StatusButtons, TypePanel } from '../panels';
import { GoTo } from '../../GoTo';
import { BillingPanel } from './BillingPanel';
import { CustomPanel } from './CustomPanel';
import { TradeFormsPanel } from './TradeFormsPanel';
import { companyTrades } from '@orbit/portal-production/server';
import { companyCustomWork } from '../../custom-data';
import { enterCompanyAction } from '@/support-actions';

/** Super Admin > Companies > one company: profile, portals and people. */
export default async function CompanyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ added?: string; adminAdded?: string; adminError?: string; freeError?: string; supportError?: string }> }) {
  const me = await requireSuperAdminPage();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const db = await getDb();
  const [c] = await db.select().from(companies).where(eq(companies.id, id.data));
  if (!c) notFound();
  const industry = await withTenant(db, { companyId: c.id, userId: me.userId }, (tx) => companyIndustry(tx, c.id));
  if (industry === 'realestate') {
    // CRM clients have their own page; what an action reported (added, adminError...) goes along.
    const q = new URLSearchParams(Object.entries(await searchParams).filter((x): x is [string, string] => typeof x[1] === 'string')).toString();
    return <GoTo href={`/super-admin/crm/companies/${c.id}${q ? `?${q}` : ''}`} />;
  }
  const people = await loadPeople(c.id, me.userId);
  const portals = await withTenant(db, { companyId: c.id, userId: me.userId }, (tx) =>
    tx
      .select({ portal: companyPortals.portal, enabled: companyPortals.enabled, workflow: workflowDefinitions.name, version: workflowDefinitions.version })
      .from(companyPortals)
      .leftJoin(workflowDefinitions, eq(workflowDefinitions.id, companyPortals.workflowDefinitionId))
      .where(eq(companyPortals.companyId, c.id)),
  );
  const portalStates = await loadPortals(c.id, me.userId);
  // The trade forms the company works in (Production portal); empty before its settings exist.
  const trades = await withTenant(db, { companyId: c.id, userId: me.userId }, (tx) => companyTrades(tx, c.id)).catch(() => [] as string[]);
  const languages = await loadLanguages(c.id, me.userId);
  const memberPortalRows = await loadMemberPortals(c.id, me.userId, people.map((p) => p.id));
  const admins = people.filter((p) => p.role === 'company_admin');
  const registeredBy = [...admins].sort((a, b) => a.joinedAt.getTime() - b.joinedAt.getTime())[0];
  const active = people.filter((p) => p.status === 'active');
  const billing = await loadCompanyBilling(c.id, me.userId);
  // Before migration 0015 the custom tables are missing: the panel is simply left out.
  const custom = await companyCustomWork(c.id, me.userId).catch(() => null);
  const sp = await searchParams;
  const added = sp.added === '1';
  const currentAdmins = admins; // loadPeople already leaves out removed people

  const details: [string, React.ReactNode][] = [
    ['Company name', c.name],
    ['Company type', INDUSTRIES.find((i) => i.id === industry)?.name ?? industry],
    ['Status', <StatusChip key="s" status={companyStatusChip(c.status)} />],
    ['Stage', <span key="st" style={{ textTransform: 'capitalize' }}>{c.stage}</span>],
    ['Email domains', c.emailDomains.join(', ') || '-'],
    ['Time zone', c.timezone],
    ['Data region', c.region],
    ['Registered on', fmtDate(c.createdAt)],
    ['Registered by', registeredBy ? `${registeredBy.name} (${registeredBy.email})` : '-'],
    ['Company ID', <code key="id" style={{ fontSize: 12 }}>{c.id}</code>],
    ['Short name (slug)', <code key="slug" style={{ fontSize: 12 }}>{c.slug}</code>],
    ['WorkOS organisation', c.workosOrgId ?? 'Not linked'],
  ];

  return (
    <>
      <header className="o-top">
        <span className="faint">
          <Link href="/super-admin">Companies</Link> /
        </span>
        <strong style={{ flex: 1 }}>{c.name}</strong>
        <form className="o-row">
          <StatusButtons c={c} canEnter={currentAdmins.length > 0} />
        </form>
      </header>
      <div className="o-page">
        {added && (
          <div className="o-banner ok">
            {c.name} is set up.{' '}
            {admins.length ? `${admins.map((a) => `${a.name} (${a.email})`).join(' and ')} can now sign in and will open the Company admin portal.` : ''}
          </div>
        )}
        {c.status === 'suspended' && <div className="o-banner bad">This company is blocked. Its people see "Access blocked" when they sign in.</div>}
        {c.status === 'pending' && <div className="o-banner">This company is waiting for your approval. Approving it activates its first admin and the Timesheet portal.</div>}

        <div className="o-split">
          <div className="o-stack" style={{ gap: 16 }}>
          <div className="o-panel">
            <div className="o-panel-head">
              <h2>Company details</h2>
            </div>
            <dl className="o-dl">
              {details.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </div>
            <div className="o-kpis o-sa-kpis" aria-label="People at a glance">
              <div className="o-kpi">
                <div className="v">{active.length}</div>
                <div className="l">Active people</div>
              </div>
              <div className="o-kpi">
                <div className="v">{admins.length}</div>
                <div className="l">Company admins</div>
              </div>
              <div className="o-kpi">
                <div className="v">{people.filter((p) => p.status === 'pending').length}</div>
                <div className="l">Waiting to join</div>
              </div>
              <div className="o-kpi">
                <div className="v">{portalStates.filter((p) => p.state === 'on').length}</div>
                <div className="l">Portals on</div>
              </div>
            </div>
            <div className="o-panel">
              <div className="o-panel-head">
                <h2>People by role</h2>
              </div>
              <dl className="o-dl o-sa-roles">
                {Object.entries(ROLE_LABEL).map(([role, label]) => (
                  <div key={role}>
                    <dt>{label === 'Management' ? label : `${label}s`}</dt>
                    <dd>{active.filter((p) => p.role === role).length}</dd>
                  </div>
                ))}
                <div>
                  <dt>Waiting to join</dt>
                  <dd>{people.filter((p) => p.status === 'pending').length}</dd>
                </div>
                <div>
                  <dt>Blocked</dt>
                  <dd>{people.filter((p) => p.status === 'disabled').length}</dd>
                </div>
              </dl>
            </div>
            <div className="o-panel">
              <div className="o-panel-head">
                <h2>Portals</h2>
              </div>
              <div className="o-stack" style={{ gap: 10 }}>
                {portalStates.map((p) => {
                  const wf = portals.find((x) => x.portal === p.id);
                  return (
                    <form key={p.id} className="o-row" style={{ justifyContent: 'space-between' }}>
                      <div>
                        <strong>{p.name}</strong>{' '}
                        <span className={`o-chip ${p.state === 'on' ? 'ok' : p.state === 'requested' ? 'warn' : ''}`}>
                          {p.state === 'on' ? 'On' : p.state === 'requested' ? 'Requested' : 'Not requested'}
                        </span>
                        {wf?.workflow && p.state === 'on' && <div className="faint" style={{ fontSize: 12 }}>{wf.workflow} (v{wf.version})</div>}
                      </div>
                      {p.state === 'on' ? (
                        <button className="o-btn small" formAction={setPortalEnabledAction.bind(null, c.id, p.id, false)}>
                          Turn off
                        </button>
                      ) : (
                        <button className="o-btn small ok" formAction={setPortalEnabledAction.bind(null, c.id, p.id, true)}>
                          {p.state === 'requested' ? 'Approve' : 'Turn on'}
                        </button>
                      )}
                    </form>
                  );
                })}
              </div>
            </div>
            <PeoplePanel c={c} base={`/super-admin/companies/${c.id}`} people={people} portals={portalStates} rows={memberPortalRows} />
          </div>

          <div className="o-stack" style={{ gap: 16 }}>
            <div className="o-panel o-sa-support">
              <div className="o-panel-head">
                <h2>Support access</h2>
              </div>
              {sp.supportError && (
                <div className="o-banner bad" role="alert">
                  This company has no active company admin yet (or is not active), so it can&apos;t be opened. Approve it or add an admin first.
                </div>
              )}
              <p className="faint" style={{ fontSize: 12.5, marginTop: 0 }}>
                Open {c.name} with company admin access to set it up or help them. You stay signed in as yourself and can leave any time from the bar at the
                top. Changes are real and recorded.
              </p>
              <form action={enterCompanyAction.bind(null, c.id)}>
                <button className="o-btn primary" type="submit" disabled={c.status !== 'active' || currentAdmins.length === 0}>
                  Enter company as admin
                </button>
              </form>
            </div>
            <AdminsPanel c={c} admins={currentAdmins} added={sp.adminAdded === '1'} error={sp.adminError} />
            <BillingPanel companyId={c.id} b={billing} error={sp.freeError} />
            {custom && <CustomPanel companyId={c.id} plan={custom.plan} requests={custom.requests} currency={billing.settings.currency} />}
            <TypePanel c={c} industry={industry} />
            <TradeFormsPanel key={trades.join()} companyId={c.id} industry={industry} trades={trades} />
            <LanguagesPanel c={c} l={languages} />
            <StagePanel c={c} />
          </div>
        </div>

      </div>
    </>
  );
}
