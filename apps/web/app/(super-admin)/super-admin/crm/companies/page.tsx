import Link from 'next/link';
import { StatusChip } from '@orbit/ui';
import { money } from '@/billing/plans';
import { STATUS_LABEL } from '../../billing-labels';
import { companyStatusChip, fmtDate, requireSuperAdminPage } from '../../data';
import { doneSteps, loadCrmClients, type CrmClient } from '../data';

const SHOW: [string, string, (r: CrmClient) => boolean][] = [
  ['', 'All', () => true],
  ['pending', 'Waiting', (r) => r.company.status === 'pending'],
  ['trial', 'Free trial', (r) => r.company.status === 'active' && r.billing.state.status === 'trial'],
  ['paid', 'Subscribed', (r) => r.plan.subscribed],
  ['ended', 'Ended or blocked', (r) => r.company.status === 'suspended' || (r.company.status === 'active' && !r.billing.state.usable)],
];

/** Super Admin > CRM > Companies: plan, use and set-up of every CRM client. */
export default async function CrmCompanies({ searchParams }: { searchParams: Promise<{ show?: string; q?: string }> }) {
  const me = await requireSuperAdminPage();
  const f = await searchParams;
  const all = await loadCrmClients(me.userId);
  const show = SHOW.find((s) => s[0] === (f.show ?? '')) ?? SHOW[0];
  const q = (f.q ?? '').trim().toLowerCase();
  const rows = all.filter(show[2]).filter((r) => !q || r.company.name.toLowerCase().includes(q) || r.company.emailDomains.join(' ').includes(q));
  return (
    <>
      <header className="o-top">
        <strong style={{ flex: 1 }}>CRM companies</strong>
        <Link className="o-btn small primary" href="/super-admin/crm/new">
          Add company
        </Link>
      </header>
      <div className="o-page">
        <div className="o-row" style={{ flexWrap: 'wrap', gap: 10 }}>
          <nav className="o-seg" aria-label="Show">
            {SHOW.map(([id, label, is]) => (
              <Link key={id} href={`?${new URLSearchParams({ ...(id ? { show: id } : {}), ...(q ? { q } : {}) })}`} aria-current={show[0] === id ? 'page' : undefined}>
                {label} ({all.filter(is).length})
              </Link>
            ))}
          </nav>
          <form className="o-row" style={{ gap: 6 }}>
            {show[0] && <input type="hidden" name="show" value={show[0]} />}
            <input className="o-input" name="q" defaultValue={f.q} placeholder="Company name" aria-label="Search by company name" style={{ width: 190 }} />
            <button className="o-btn small">Search</button>
          </form>
        </div>
        <div className="o-panel flush">
          <div className="o-scroll">
            <table className="o-table">
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Subscription</th>
                  <th>Price</th>
                  <th className="num">People</th>
                  <th className="num">Property sites</th>
                  <th className="num">Leads, 30 days</th>
                  <th>Set-up</th>
                  <th>Registered</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const b = r.billing;
                  const st = STATUS_LABEL[b.state.status];
                  const cur = b.settings.currency;
                  const yearly = r.plan.yearly !== null;
                  const [n, per] = r.plan.subscribed && b.price !== null ? [b.price, b.per] : yearly ? [r.plan.yearly, 'year'] : [r.plan.monthly, 'month'];
                  return (
                    <tr key={r.company.id}>
                      <td>
                        <Link href={`/super-admin/crm/companies/${r.company.id}`}>
                          <strong>{r.company.name}</strong>
                        </Link>
                        <div className="faint" style={{ fontSize: 11 }}>{r.company.emailDomains.join(', ')}</div>
                      </td>
                      <td>
                        {r.company.status === 'active' ? <span className={`o-chip ${st.tone}`}>{st.label}</span> : <StatusChip status={companyStatusChip(r.company.status)} />}
                        {r.company.status === 'active' && b.state.status === 'trial' && <div className="faint" style={{ fontSize: 11 }}>{b.state.trialDaysLeft} days left</div>}
                      </td>
                      <td>
                        {n === null ? <span className="faint">Not agreed</span> : `${money(n, cur)} / ${per}`}
                        {n !== null && !r.plan.listed && <div className="faint" style={{ fontSize: 11 }}>Special price</div>}
                      </td>
                      <td className="num">{r.people} of {r.plan.people}</td>
                      <td className="num">{r.usage.sites.length} of {r.plan.sites ?? 'all'}</td>
                      <td className="num">{r.usage.recent}</td>
                      <td>
                        <span className="sa-progress">
                          <progress max={r.steps.length} value={doneSteps(r)} aria-label="Set-up" />
                          {doneSteps(r)}/{r.steps.length}
                        </span>
                      </td>
                      <td>{fmtDate(r.company.createdAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {rows.length === 0 && <div className="o-empty">{all.length ? 'No company matches.' : 'No CRM companies yet.'}</div>}
        </div>
      </div>
    </>
  );
}
