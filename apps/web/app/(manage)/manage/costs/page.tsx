import { redirect } from 'next/navigation';
import { canSeeProjectCosts, projectCostReport } from '@orbit/core/costing';
import { getSession, query } from '@orbit/core/next';
import { EmptyState } from '@orbit/ui';
import { CostPanel } from '@/costing/CostPanel';
import { CurrencyPicker } from '@/costing/CurrencyPicker';
import { CostsClient } from './CostsClient';

export const dynamic = 'force-dynamic';

/** GM: what each project has cost so far (labour, purchase, manager and other), and what is still missing. */
export default async function ProjectCostsPage() {
  const s = await getSession();
  if (s.state !== 'ok' || !canSeeProjectCosts(s.ctx)) redirect('/manage');
  const report = await query((tx, ctx) => projectCostReport(tx, ctx));
  return (
    <>
      <header className="o-top">
        <strong>Project costs</strong>
        {report.ready && (
          <div style={{ marginLeft: 'auto' }}>
            <CurrencyPicker currency={report.currency} />
          </div>
        )}
      </header>
      <div className="o-page">
        <p className="muted" style={{ fontSize: 13, margin: 0, maxWidth: '80ch' }}>
          Labour comes from <strong>locked timesheets</strong> priced at each person&apos;s cost per hour (entered by the engineer or manager before the week locks). Purchase is the value of every{' '}
          <strong>purchase order</strong> for the project, before tax, plus main store stock issued to it at its average cost. Production material is what the production store issued
          to the project&apos;s work orders, at its cost per unit (the opening stock cost, or what it cost coming in from Purchase); material bought for production is counted here
          once, not under Purchase. Add managers&apos; and engineers&apos; time and any other cost below: the report updates straight away.
        </p>
        {!report.ready ? (
          <EmptyState title="Project costs switch on after the latest database update." />
        ) : (
          <>
            <CostPanel report={report} full />
            <CostsClient report={report} />
          </>
        )}
      </div>
    </>
  );
}
