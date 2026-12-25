import Link from 'next/link';
import { KpiStrip } from '@orbit/ui';
import { money } from '@/billing/plans';
import { approveCompanyAction } from '../actions';
import { requireSuperAdminPage } from '../data';
import { attention, doneSteps, loadCrmClients } from './data';

/** Super Admin > CRM > Overview: the clients at a glance, and who needs something from us. */
export default async function CrmOverview() {
  const me = await requireSuperAdminPage();
  const rows = await loadCrmClients(me.userId);
  const by = (s: string) => rows.filter((r) => r.company.status === 'active' && r.billing.state.status === s).length;
  const paying = rows.filter((r) => r.plan.subscribed);
  const monthly = (cur: string) => paying.filter((r) => r.billing.settings.currency === cur).reduce((n, r) => n + (r.billing.price ?? 0) / (r.billing.per === 'year' ? 12 : 1), 0);
  const income = (['INR', 'AED', 'GBP', 'USD'] as const).map((c) => [c, Math.round(monthly(c))] as const).filter(([c, n]) => c === 'INR' || n > 0);
  const work = rows.map((r) => ({ r, why: attention(r) })).filter((x) => x.why.length);
  const setup = rows.filter((r) => r.company.status === 'active' && doneSteps(r) < r.steps.length).sort((a, b) => doneSteps(a) - doneSteps(b));
  return (
    <>
      <header className="o-top">
        <strong style={{ flex: 1 }}>CRM overview</strong>
        <Link className="o-btn small primary" href="/super-admin/crm/new">
          Add company
        </Link>
      </header>
      <div className="o-page">
        <KpiStrip
          items={[
            { value: String(rows.length), label: 'CRM companies', icon: 'building', href: '/super-admin/crm/companies' },
            { value: String(rows.filter((r) => r.company.status === 'pending').length), label: 'Waiting for approval', icon: 'clock', href: '/super-admin/crm/companies?show=pending', tone: rows.some((r) => r.company.status === 'pending') ? 'hivis' : undefined },
            { value: String(by('trial')), label: 'On free trial', icon: 'calendar', href: '/super-admin/crm/companies?show=trial' },
            { value: String(paying.length), label: 'Subscribed', icon: 'check', href: '/super-admin/crm/companies?show=paid' },
            ...income.map(([c, n]) => ({ icon: 'trend' as const, value: money(n, c), label: c === 'INR' ? 'Income a month, before GST' : `Income a month (${c})` })),
          ]}
        />
        <section className="o-panel">
          <div className="o-panel-head">
            <h2>Needs you</h2>
          </div>
          {work.length === 0 && <p className="muted" style={{ margin: 0 }}>Nothing right now.</p>}
          {work.map(({ r, why }) => (
            <form key={r.company.id} className="crm-task">
              <div>
                <Link href={`/super-admin/crm/companies/${r.company.id}`}>
                  <strong>{r.company.name}</strong>
                </Link>
                <small>{why.join(' · ')}</small>
              </div>
              {r.company.status === 'pending' ? (
                <button className="o-btn small ok" formAction={approveCompanyAction.bind(null, r.company.id)}>
                  Approve
                </button>
              ) : (
                <Link className="o-btn small" href={`/super-admin/crm/companies/${r.company.id}`}>
                  Open
                </Link>
              )}
            </form>
          ))}
        </section>
        <section className="o-panel">
          <div className="o-panel-head">
            <h2>Set-up in progress</h2>
          </div>
          {setup.length === 0 && <p className="muted" style={{ margin: 0 }}>{rows.length ? 'Every client is fully set up.' : 'No CRM clients yet. Add the first one, or share the CRM page: /crm.'}</p>}
          {setup.slice(0, 10).map((r) => (
            <div key={r.company.id} className="crm-task">
              <div>
                <Link href={`/super-admin/crm/companies/${r.company.id}`}>
                  <strong>{r.company.name}</strong>
                </Link>
                <small>Next: {r.steps.find((s) => !s.done)!.label}</small>
              </div>
              <span className="sa-progress">
                <progress max={r.steps.length} value={doneSteps(r)} aria-label={`Set-up of ${r.company.name}`} />
                {doneSteps(r)} of {r.steps.length}
              </span>
            </div>
          ))}
          {setup.length > 10 && <Link href="/super-admin/crm/companies">See all {setup.length}</Link>}
        </section>
      </div>
    </>
  );
}
