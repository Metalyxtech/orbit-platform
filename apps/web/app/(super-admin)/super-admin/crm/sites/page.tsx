import Link from 'next/link';
import { KpiStrip } from '@orbit/ui';
import { fmtDate, requireSuperAdminPage } from '../../data';
import { loadCrmClients } from '../data';

/** Super Admin > CRM > Property sites: every client's connections, the ones with a problem first. */
export default async function CrmSites() {
  const me = await requireSuperAdminPage();
  const rows = (await loadCrmClients(me.userId)).flatMap((r) => r.usage.sites.map((s) => ({ ...s, company: r.company }))).sort((a, b) => Number(!!b.attention) - Number(!!a.attention) || a.company.name.localeCompare(b.company.name));
  const n = (state: string) => rows.filter((r) => r.state === state).length;
  return (
    <>
      <header className="o-top">
        <strong>Property sites</strong>
      </header>
      <div className="o-page">
        <KpiStrip items={[{ value: String(n('connected')), icon: 'check', label: 'Connected' }, { value: String(n('waiting')), icon: 'clock', label: 'Waiting for the site' }, { value: String(n('chosen')), icon: 'calendar', label: 'Not started' }, { value: String(rows.filter((r) => r.attention).length), icon: 'lock', label: 'With a problem', tone: rows.some((r) => r.attention) ? 'hivis' : undefined }]} />
        <div className="o-panel flush">
          <div className="o-scroll">
            <table className="o-table">
              <thead>
                <tr>
                  <th>Property site</th>
                  <th>Company</th>
                  <th>Status</th>
                  <th className="num">Leads</th>
                  <th>Last lead</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td><strong>{r.name}</strong></td>
                    <td><Link href={`/super-admin/crm/companies/${r.company.id}#sites`}>{r.company.name}</Link></td>
                    <td>
                      <span className={`o-chip ${r.tone}`}>{r.label}</span>
                      {r.attention && <div className="muted" style={{ fontSize: 12, maxWidth: 420, whiteSpace: 'normal' }}>{r.attention}</div>}
                    </td>
                    <td className="num">{r.leads}</td>
                    <td>{r.lastAt ? fmtDate(r.lastAt) : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length === 0 && <div className="o-empty">No client has added a property site yet.</div>}
        </div>
      </div>
    </>
  );
}
