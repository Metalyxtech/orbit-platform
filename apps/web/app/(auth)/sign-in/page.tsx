import { asc } from 'drizzle-orm';
import { demoPasscode, devAuthEnabled, getDb } from '@orbit/core/next';
import { users } from '@orbit/db';
import { Icon } from '@orbit/ui';
import { AuthCard } from '../AuthCard';
import { EmailSignIn } from '../EmailSignIn';
import { SsoButtons } from '../SsoButtons';
import { WorkspaceTiles } from '../WorkspaceTiles';

export const dynamic = 'force-dynamic';

export default async function SignIn({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const dev = devAuthEnabled();
  // Shown only while the demo space is on (a passcode is set); the passcode itself is never shown.
  const demo = !!(await demoPasscode());
  const people = dev ? await (await getDb()).select().from(users).orderBy(asc(users.name)) : [];
  return (
    <AuthCard
      title="Welcome back"
      kicker={
        <>
          <span className="o-auth-dot" aria-hidden /> Secure company workspace
        </>
      }
      brand={<WorkspaceTiles />}
      variant="workspace"
      topLink={
        <>
          New to SteelConnect360?{' '}
          <a className="o-reg-cta" href="/register-company">
            Register your company
          </a>
        </>
      }
    >
      <p className="o-auth-lead">Sign in to your timesheets, HR, approvals and every portal your company runs on SteelConnect360.</p>

      {error && (
        <div className="o-banner bad" role="alert" style={{ marginBottom: 16 }}>
          Sign-in did not complete. Please try again, or use another sign-in method below.
        </div>
      )}

      <SsoButtons />

      <div className="o-auth-or" role="separator">
        <span>or use your work email</span>
      </div>

      <EmailSignIn />

      <p className="o-auth-foot">
        Need access? Ask your company admin to invite you. <a href="/pricing">Plans and pricing</a>. Selling property? <a href="/crm">Open the CRM</a>
      </p>

      {demo && (
        <a className="o-sso-btn" href="/demo" style={{ marginTop: 12 }}>
          <Icon name="target" size={16} />
          <span>Demo login (passcode needed)</span>
        </a>
      )}

      {dev && (
        <div className="o-devlist">
          <div>Local development: sign in as</div>
          {people.map((u) => (
            <a key={u.id} href={`/auth/dev?email=${encodeURIComponent(u.email)}`}>
              {u.name} <span>{u.email}</span>
            </a>
          ))}
        </div>
      )}
    </AuthCard>
  );
}
