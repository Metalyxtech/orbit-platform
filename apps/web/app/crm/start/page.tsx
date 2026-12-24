import { asc } from 'drizzle-orm';
import { devAuthEnabled, getDb } from '@orbit/core/next';
import { users } from '@orbit/db';
import { MARKETS } from '@orbit/portal-crm/market';
import { DEFAULT_PICK, encodePick, parsePick, quote, quoteName } from '@orbit/portal-crm/packages';
import { PolicyLinks } from '@/legal/PolicyLinks';
import { EmailSignIn } from '../../(auth)/EmailSignIn';
import { SsoButtons } from '../../(auth)/SsoButtons';
import { CrmFrame } from '../CrmFrame';

export const metadata = { title: 'Sign in · EstateDesk CRM' };
export const dynamic = 'force-dynamic';

/** CRM sign-in, for a new company, someone joining their company, or a returning person. */
export default async function CrmStart({ searchParams }: { searchParams: Promise<{ mode?: string; package?: string; plan?: string; error?: string }> }) {
  const sp = await searchParams;
  const mode = sp.mode === 'new' || sp.mode === 'join' ? sp.mode : 'signin';
  const pick = parsePick(sp.plan ?? sp.package) ?? DEFAULT_PICK;
  const choice = mode === 'new' ? encodePick(pick) : mode;
  const extra = `&crm=${choice}${mode === 'signin' ? '' : '&hint=sign-up'}`;
  const people = devAuthEnabled() ? await (await getDb()).select().from(users).orderBy(asc(users.name)) : [];
  return (
    <CrmFrame>
      <h1>{mode === 'new' ? 'Create your account' : mode === 'join' ? 'Join your company' : 'Sign in'}</h1>
      <p>{mode === 'new' ? 'First your account, then your company’s name. It takes about two minutes.' : mode === 'join' ? 'Sign in first, then choose your company from the list.' : 'Open your leads, follow-ups and bookings.'}</p>
      {mode === 'new' && (
        <div className="picked">
          <span>
            <strong>{quoteName(quote(pick.people, pick.sites.length, pick.market))}</strong>, {pick.people} {pick.people === 1 ? 'person' : 'people'}
          </span>
          <a href={`${MARKETS[pick.market].landing}#packages`}>Change</a>
        </div>
      )}
      {sp.error && (
        <p className="err" role="alert">
          Sign-in did not finish. Try again, or use another way below.
        </p>
      )}
      <SsoButtons extra={extra} />
      <div className="o-auth-or" role="separator">
        <span>or use your work email</span>
      </div>
      <EmailSignIn extra={extra} label="Continue" />
      <p>{mode === 'signin' ? <>New here? <a href="/crm#packages">Choose a plan</a> or <a href="/crm/start?mode=join">join your company</a>.</> : <>Already have an account? <a href="/crm/start?mode=signin">Sign in</a></>}</p>
      <p className="o-auth-legal">
        <PolicyLinks />
      </p>
      {people.length > 0 && (
        <div className="o-devlist">
          <div>Local development: sign in as</div>
          {people.map((u) => (
            <a key={u.id} href={`/auth/dev?email=${encodeURIComponent(u.email)}&crm=${choice}`}>
              {u.name} <span>{u.email}</span>
            </a>
          ))}
        </div>
      )}
    </CrmFrame>
  );
}
