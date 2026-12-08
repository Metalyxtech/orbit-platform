import { getSession } from '@orbit/core/next';
import { leaveCompanyAction } from './support-actions';

/** Shown on every company page while a Super Admin is inside the company (support access). */
export async function SupportBanner() {
  const s = await getSession();
  if (s.state !== 'ok' || !s.ctx.support) return null;
  return (
    <form action={leaveCompanyAction} className="o-banner warn o-support-bar" role="status">
      <span>
        <strong>Super Admin access:</strong> you are inside <strong>{s.ctx.companyName}</strong> with company admin access ({s.ctx.support.adminName}). Changes are saved
        for real.
      </span>
      <button type="submit" className="o-btn small">
        Leave company
      </button>
    </form>
  );
}
