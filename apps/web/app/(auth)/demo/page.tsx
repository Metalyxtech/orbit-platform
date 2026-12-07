import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { demoGateOpen, demoPasscode, getDb } from '@orbit/core/next';
import { AuthCard } from '../AuthCard';
import { demoCompanyId, demoPeople } from './people';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Demo space', robots: { index: false, follow: false } };

const ROLE_ORDER = ['company_admin', 'management', 'project_manager', 'supervisor', 'employee'];

/** Demo sign-in: closed (404) without a passcode in SSM; asks for it; then lists the demo people. */
export default async function Demo({ searchParams }: { searchParams: Promise<{ wrong?: string }> }) {
  if (!(await demoPasscode())) notFound();
  const { wrong } = await searchParams;
  if (!(await demoGateOpen())) {
    return (
      <AuthCard title="Demo space">
        <p className="o-auth-lead">Enter the demo passcode to choose a demo person.</p>
        {wrong && (
          <div className="o-banner bad" role="alert" style={{ marginBottom: 12 }}>
            That passcode is not right.
          </div>
        )}
        <form action="/demo/enter" method="post" className="o-auth-form">
          <label className="o-field">
            Passcode
            <input className="o-input" type="password" name="passcode" autoComplete="off" required autoFocus />
          </label>
          <button className="o-btn primary" type="submit" style={{ marginTop: 10 }}>
            Continue
          </button>
        </form>
      </AuthCard>
    );
  }
  const db = await getDb();
  const c = await demoCompanyId(db);
  const people = c ? await demoPeople(db, c.id) : [];
  people.sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || a.name.localeCompare(b.name));
  return (
    <AuthCard title={c ? c.name : 'Demo space'} wide>
      {!people.length ? (
        <p className="o-auth-lead">The demo space is switched off or not created yet.</p>
      ) : (
        <>
          <p className="o-auth-lead">
            Sign in as any of the {people.length} people below. Use another browser or a private window to be two people at once.
          </p>
          {/* No inner scroll box: on a Mac its scrollbar is hidden, so half the people looked missing. */}
          <form action="/demo/as" method="post" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 230px), 1fr))', gap: 6 }}>
            {people.map((p) => (
              <button key={p.id} className="o-btn" type="submit" name="user" value={p.id} style={{ justifyContent: 'space-between', display: 'flex', gap: 8, minWidth: 0 }}>
                <strong style={{ whiteSpace: 'nowrap' }}>{p.name}</strong>
                <span className="muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12 }} title={p.title ?? ''}>
                  {p.title}
                </span>
              </button>
            ))}
          </form>
        </>
      )}
    </AuthCard>
  );
}
