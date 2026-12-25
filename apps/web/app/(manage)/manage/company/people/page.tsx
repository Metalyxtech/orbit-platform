import { redirect } from 'next/navigation';
import { getSession, query } from '@orbit/core/next';
import { billingState } from '@/billing/state';
import { flowEditors } from '@/company-admin/approvals';
import { peopleWithAccess } from '@/company-admin/access';
import { PeopleClient, type PeopleView } from './PeopleClient';

export const dynamic = 'force-dynamic';

/** Company admin > People and portals: who can open which portal, and their role inside it. */
export default async function PeoplePortals({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const v = (await searchParams).view;
  const view: PeopleView = v === 'crew' || v === 'portals' ? v : 'staff';
  const s = await getSession();
  if (s.state !== 'ok' || s.ctx.role !== 'company_admin') redirect('/manage');
  const [{ data, choices }, seats, flows] = await query(async (tx, ctx) => {
    const people = await peopleWithAccess(tx, ctx);
    // Seats on a per-user plan, so the admin knows when a new person needs more seats.
    const b = await tx.transaction((sp) => billingState(sp, ctx)).catch(() => null);
    const paid = b && (b.status === 'active' || b.status === 'past_due');
    // Approval flows for the By portal view; a failure only hides the flow bars.
    const flows = view === 'portals' ? await tx.transaction((sp) => flowEditors(sp, ctx)).catch(() => null) : null;
    return [people, paid && b.perUser && b.seats !== null ? { used: b.seatsUsed, total: b.seats } : null, flows] as const;
  });
  return (
    <>
      <header className="o-top">
        <strong>People and portals</strong>
      </header>
      <PeopleClient data={data} choices={choices} me={s.ctx.membershipId} seats={seats} view={view} flows={flows} />
    </>
  );
}
