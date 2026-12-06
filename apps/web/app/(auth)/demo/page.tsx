import { and, asc, eq, like } from 'drizzle-orm';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DEMO_SLUG, demoGateOpen, demoPasscode, getDb } from '@orbit/core/next';
import { companies, memberships, users, withTenant } from '@orbit/db';
import { AuthCard } from '../AuthCard';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Demo space', robots: { index: false, follow: false } };

const NO_USER = '00000000-0000-0000-0000-000000000000';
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
  const [c] = await db
    .select({ id: companies.id, name: companies.name })
    .from(companies)
    .where(and(eq(companies.slug, DEMO_SLUG), eq(companies.status, 'active')));
  const people = c
    ? await withTenant(db, { companyId: c.id, userId: NO_USER }, (tx) =>
        tx
          .select({ id: users.id, name: users.name, title: memberships.title, role: memberships.role })
          .from(memberships)
          .innerJoin(users, eq(users.id, memberships.userId))
          .where(and(eq(memberships.companyId, c.id), eq(memberships.status, 'active'), like(users.workosUserId, 'demo|%')))
          .orderBy(asc(users.name)),
      )
    : [];
  people.sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || a.name.localeCompare(b.name));
  return (
    <AuthCard title={c ? c.name : 'Demo space'}>
      {!people.length ? (
        <p className="o-auth-lead">The demo space is switched off or not created yet.</p>
      ) : (
        <>
          <p className="o-auth-lead">Sign in as anyone below. Use another browser or a private window to be two people at once.</p>
          <form action="/demo/as" method="post" style={{ display: 'grid', gap: 6, maxHeight: '60vh', overflowY: 'auto' }}>
            {people.map((p) => (
              <button key={p.id} className="o-btn" type="submit" name="user" value={p.id} style={{ justifyContent: 'space-between', display: 'flex', gap: 8 }}>
                <strong>{p.name}</strong>
                <span className="muted">{p.title}</span>
              </button>
            ))}
          </form>
        </>
      )}
    </AuthCard>
  );
}
