import Link from 'next/link';
import { KpiStrip, StatusChip } from '@orbit/ui';
import { approveCompanyAction } from './actions';
import { crmCompanyIds } from './crm/data';
import { companyStatusChip, fmtDate, loadCompanies, loadPeople, loadPortals, requireSuperAdminPage } from './data';

/** Super Admin > Companies: one compact row per manufacturing company. CRM clients are under CRM. */
export default async function Companies() {
  const me = await requireSuperAdminPage();
  const everyone = await loadCompanies();
  const crm = await crmCompanyIds(everyone.map((c) => c.id), me.userId);
  const rows = everyone.filter((c) => !crm.has(c.id));
  const people = await Promise.all(rows.map((c) => loadPeople(c.id, me.userId)));
  const portals = await Promise.all(rows.map((c) => loadPortals(c.id, me.userId)));
  const order = { pending: 0, active: 1, suspended: 2 } as const;
  const list = rows
    .map((c, i) => ({ c, people: people[i], portals: portals[i] }))
    .sort((a, b) => order[a.c.status] - order[b.c.status] || a.c.name.localeCompare(b.c.name));
  const count = (s: string) => rows.filter((c) => c.status === s).length;

  return (
    <>
      <header className="o-top">
        <strong style={{ flex: 1 }}>Companies</strong>
        <Link className="o-btn small primary" href="/super-admin/companies/new">
          Add company
        </Link>
      </header>
      <div className="o-page">
        <KpiStrip
          items={[
            { value: String(rows.length), label: 'Companies', icon: 'building' },
            { value: String(count('pending')), label: 'Waiting for approval', icon: 'clock', tone: count('pending') ? 'hivis' : undefined },
            { value: String(count('suspended')), label: 'Blocked', icon: 'lock' },
            { value: String(people.reduce((n, p) => n + p.length, 0)), label: 'People', icon: 'team' },
            { value: String(people.reduce((n, p) => n + p.filter((m) => m.status === 'pending').length, 0)), label: 'People waiting to join', icon: 'user' },
            { value: String(crm.size), label: 'CRM companies', icon: 'grid', href: '/super-admin/crm/companies' },
          ]}
        />
        <div className="o-panel flush">
          <div className="o-scroll">
          <table className="o-table">
            <thead>
              <tr>
                <th>Company</th>
                <th>Status</th>
                <th>Stage</th>
                <th>Portals</th>
                <th className="num">People</th>
                <th className="num">Waiting to join</th>
                <th>Registered</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map(({ c, people: p, portals: ps }) => (
                <tr key={c.id}>
                  <td>
                    <Link href={`/super-admin/companies/${c.id}`}>
                      <strong>{c.name}</strong>
                    </Link>
                    <div className="faint" style={{ fontSize: 11 }}>{c.emailDomains.join(', ')}</div>
                  </td>
                  <td>
                    <StatusChip status={companyStatusChip(c.status)} />
                  </td>
                  <td style={{ textTransform: 'capitalize' }}>{c.stage}</td>
                  <td>
                    <span className="o-row" style={{ gap: 4, flexWrap: 'wrap' }}>
                      {ps.filter((x) => x.state !== 'none').map((x) => (
                        <span key={x.id} className={`o-chip ${x.state === 'on' ? 'ok' : 'warn'}`} title={x.state === 'on' ? 'On' : 'Requested, waiting for you'}>
                          {x.name}
                          {x.state === 'requested' ? ' (requested)' : ''}
                        </span>
                      ))}
                      {ps.every((x) => x.state === 'none') && <span className="faint">None</span>}
                    </span>
                  </td>
                  <td className="num">{p.filter((m) => m.status === 'active').length}</td>
                  <td className="num">{p.filter((m) => m.status === 'pending').length || '-'}</td>
                  <td>{fmtDate(c.createdAt)}</td>
                  <td>
                    <form className="o-row" style={{ justifyContent: 'flex-end' }}>
                      {c.status === 'pending' && (
                        <button className="o-btn small ok" formAction={approveCompanyAction.bind(null, c.id)}>
                          Approve
                        </button>
                      )}
                      <Link className="o-btn small" href={`/super-admin/companies/${c.id}`}>
                        View
                      </Link>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          {list.length === 0 && <div className="o-empty">No companies yet.</div>}
        </div>
      </div>
    </>
  );
}
