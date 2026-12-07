import { redirect } from 'next/navigation';
import { costCurrency, ratesBoard } from '@orbit/core/costing';
import { getSession, query } from '@orbit/core/next';
import { EmptyState } from '@orbit/ui';
import { RatesClient } from './RatesClient';

export const dynamic = 'force-dynamic';

/** Engineers and managers: each person's cost per hour, used to price their locked timesheet hours. */
export default async function CostRatesPage({ searchParams }: { searchParams: Promise<{ missing?: string }> }) {
  const s = await getSession();
  if (s.state !== 'ok') redirect('/sign-in');
  const sp = await searchParams;
  const d = await query(async (tx, ctx) => ({ board: await ratesBoard(tx, ctx), currency: await costCurrency(tx, ctx.companyId) }));
  if (d.board.ready && !d.board.canFill) redirect('/manage/home');
  return (
    <>
      <header className="o-top">
        <strong>Cost rates</strong>
      </header>
      <div className="o-page">
        <p className="muted" style={{ fontSize: 13, margin: 0, maxWidth: '80ch' }}>
          What one hour of each person costs the company: supervisors, crew, engineers, managers and other staff. It prices their <strong>locked timesheet hours</strong> in the GM&apos;s project
          cost report, and a week cannot be locked until the person has a cost. Overtime left blank is one and a half times the hourly cost. Each person&apos;s last cost is reused every week; change it only when their cost per hour changes, and the new cost applies from then on.{' '}
          {d.board.canEdit ? 'You can change any cost.' : 'You can fill a missing cost; a manager changes one already set.'}
        </p>
        {!d.board.ready ? (
          <EmptyState title="Cost rates switch on after the latest database update." />
        ) : (
          <RatesClient people={d.board.people} canEdit={d.board.canEdit} currency={d.currency} missingFirst={sp.missing === '1'} />
        )}
      </div>
    </>
  );
}
