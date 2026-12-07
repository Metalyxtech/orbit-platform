import { demoPasscode } from '@orbit/core/next';
import { getDb } from '@orbit/core/next';
import { requireSuperAdminPage } from '../data';
import { createDemoAction, setDemoOpenAction, topUpDemoAction } from './actions';
import { DEMO_ADMIN, DEMO_PEOPLE, demoPeopleCount, findDemoCompany, missingDemoPeople } from './seed';

export const dynamic = 'force-dynamic';

/** Super Admin > Demo space: a sandbox company with made-up people for trying every workflow. */
export default async function DemoSpace({ searchParams }: { searchParams: Promise<{ ok?: string; bad?: string }> }) {
  const me = await requireSuperAdminPage();
  const { ok, bad } = await searchParams;
  const db = await getDb();
  const company = await findDemoCompany(db);
  const people = company ? await demoPeopleCount(db, company.id, me.userId) : 0;
  const missing = company ? await missingDemoPeople(db, company.id, me.userId) : [];
  const passcode = !!(await demoPasscode());
  const depts = [{ name: DEMO_ADMIN.name, title: DEMO_ADMIN.title }, ...DEMO_PEOPLE];
  return (
    <>
      <header className="o-top">
        <strong style={{ flex: 1 }}>Demo space</strong>
      </header>
      <div className="o-page">
        {ok && (
          <div className="o-banner ok" role="status">
            {ok}
          </div>
        )}
        {bad && (
          <div className="o-banner bad" role="alert">
            {bad}
          </div>
        )}
        <div className="o-panel">
          <h2>What it is</h2>
          <p className="muted" style={{ maxWidth: '75ch' }}>
            A separate sandbox company with {depts.length} made-up people: GM, project manager, sales, estimator, accounts, production manager and engineers, store keepers, three supervisors with
            crews, purchase, QC and HR. It is made exactly like a client company, so every setting, approval flow and portal works the same. Its accounts sign in without WorkOS at <code>/demo</code>,
            only after the demo passcode, and can never open another company. Nothing is emailed from it.
          </p>
        </div>
        <div className="o-panel">
          <h2>Status</h2>
          <ul style={{ margin: '0 0 12px', paddingLeft: 18 }}>
            <li>Demo passcode: {passcode ? 'set (kept in AWS SSM, not shown here)' : <strong>not set: /demo stays closed until it is</strong>}</li>
            <li>Demo company: {company ? `${company.name}, ${company.status === 'active' ? 'switched on' : 'switched off'}, ${people} people` : 'not created yet'}</li>
          </ul>
          {!company ? (
            <form action={createDemoAction}>
              <button className="o-btn primary" type="submit">
                Create demo space
              </button>
            </form>
          ) : (
            <div className="o-row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <form action={setDemoOpenAction}>
                <input type="hidden" name="open" value={company.status === 'active' ? '0' : '1'} />
                <button className="o-btn" type="submit">
                  {company.status === 'active' ? 'Switch demo space off' : 'Switch demo space on'}
                </button>
              </form>
              {missing.length > 0 && (
                <form action={topUpDemoAction}>
                  <button className="o-btn primary" type="submit">
                    Add {missing.length} missing {missing.length === 1 ? 'person' : 'people'}
                  </button>
                </form>
              )}
            </div>
          )}
          {missing.length > 0 && (
            <p className="muted" style={{ fontSize: 13, marginTop: 8 }}>
              Not in the demo company yet: {missing.map((p) => `${p.name} (${p.title})`).join(', ')}.
            </p>
          )}
          <p className="muted" style={{ fontSize: 13, marginTop: 12 }}>
            To remove it and everything made in it for good, run <code>pnpm db:demo-delete</code> with the database owner URL.
          </p>
        </div>
      </div>
    </>
  );
}
