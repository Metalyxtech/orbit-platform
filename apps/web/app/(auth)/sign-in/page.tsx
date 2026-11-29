import { asc } from 'drizzle-orm';
import { devAuthEnabled, getDb } from '@orbit/core/next';
import { users } from '@orbit/db';
import { Icon } from '@orbit/ui';
import { AuthCard } from '../AuthCard';
import { PortalShowcase } from '../PortalShowcase';

export const dynamic = 'force-dynamic';

function MicrosoftLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 21 21" aria-hidden>
      <rect x="1" y="1" width="9" height="9" fill="#F25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7FBA00" />
      <rect x="1" y="11" width="9" height="9" fill="#00A4EF" />
      <rect x="11" y="11" width="9" height="9" fill="#FFB900" />
    </svg>
  );
}

function GoogleLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

const TRUST = [
  { icon: 'lock', title: 'Encrypted sign-in', text: 'Single sign-on; we never see your password' },
  { icon: 'shield', title: 'Your data, isolated', text: 'Each company is walled off at row level' },
  { icon: 'file', title: 'Full audit trail', text: 'Every approval and change is recorded' },
] as const;

export default async function SignIn({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const dev = devAuthEnabled();
  const people = dev ? await (await getDb()).select().from(users).orderBy(asc(users.name)) : [];
  return (
    <AuthCard
      title="Welcome back"
      kicker={
        <>
          <span className="o-auth-dot" aria-hidden /> Secure company workspace
        </>
      }
      brand={<PortalShowcase />}
      topLink={
        <>
          New to SteelConnect360? <a href="/auth/login?hint=sign-up">Register your company</a>
        </>
      }
    >
      <p className="o-auth-lead">Sign in to your timesheets, HR, approvals and every portal your company runs on SteelConnect360.</p>

      {error && (
        <div className="o-banner bad" role="alert" style={{ marginBottom: 16 }}>
          Sign-in did not complete. Please try again, or use another sign-in method below.
        </div>
      )}

      <div className="o-sso">
        <a className="o-sso-btn" href="/auth/login?provider=microsoft">
          <MicrosoftLogo />
          <span>Continue with Microsoft</span>
        </a>
        <a className="o-sso-btn" href="/auth/login?provider=google">
          <GoogleLogo />
          <span>Continue with Google</span>
        </a>
      </div>

      <div className="o-auth-or" role="separator">
        <span>or use your work email</span>
      </div>

      <form action="/auth/login" method="get" className="o-auth-form">
        <label htmlFor="signin-email">Work email</label>
        <div className="o-auth-input">
          <Icon name="mail" size={16} />
          <input id="signin-email" name="email" type="email" required autoComplete="email" inputMode="email" placeholder="you@company.com" />
        </div>
        <button type="submit" className="o-btn primary block o-auth-submit">
          Continue with email
          <Icon name="right" size={14} />
        </button>
        <p className="o-auth-help">We will send a one-time code to your inbox, or use the sign-in your company has set up.</p>
      </form>

      <ul className="o-auth-trust" aria-label="Security">
        {TRUST.map((t) => (
          <li key={t.title}>
            <span className="o-auth-trust-ico">
              <Icon name={t.icon} size={15} />
            </span>
            <span>
              <strong>{t.title}</strong>
              {t.text}
            </span>
          </li>
        ))}
      </ul>

      <a className="o-auth-new" href="#portals">
        <span className="o-auth-new-tag">New</span>
        <span>
          <strong>HR and Timesheet modules</strong>
          Leave, attendance, crew timesheets and rosters, all linked.
        </span>
        <Icon name="right" size={14} />
      </a>

      <p className="o-auth-foot">
        Need access? Ask your company admin to invite you. <a href="/pricing">Plans and pricing</a>
      </p>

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
