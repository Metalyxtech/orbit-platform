import type { MemberPortalRow } from '@orbit/core';
import { legacyPortal } from '@orbit/core/portals';

type CompanyPortal = { id: string; name: string; state: 'on' | 'requested' | 'none' };

/**
 * The portals one person opens, or asked for. Admins and management open every portal the company
 * has; people without rows (joined before portal requests) have the first portals on. Changed on the
 * person's page.
 */
export function MemberPortals({ membershipId, role, companyPortals, rows }: { membershipId: string; role: string; companyPortals: CompanyPortal[]; rows: MemberPortalRow[] }) {
  if (role === 'company_admin' || role === 'management') return <span className="o-pp-chip all">Every portal</span>;
  const mine = rows.filter((r) => r.membershipId === membershipId);
  const shown = companyPortals.flatMap((p) => {
    const row = mine.find((m) => m.portal === p.id);
    const status = row ? row.status : mine.length === 0 && p.state === 'on' && legacyPortal(p.id) ? 'active' : 'off';
    return status === 'requested' || (status === 'active' && p.state === 'on') ? [{ ...p, asked: status === 'requested' }] : [];
  });
  if (!shown.length) return <span className="faint">No portal yet</span>;
  return <div className="o-pp-chips">{shown.map((p) => <span key={p.id} className={`o-pp-chip${p.asked ? ' asked' : ''}`}>{p.name}{p.asked ? ' · asked' : ''}</span>)}</div>;
}
