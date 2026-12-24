import { redirect } from 'next/navigation';
import { getSession } from '@orbit/core/next';
import { PACKAGES } from '@orbit/portal-crm/packages';
import { TRIAL_DAYS } from '@/billing/plans';
import { joinableCompanies } from '@/company-directory';
import { crmChoice } from '@/crm/entry';
import { requireAgreement } from '@/legal/gate';
import { joinCompanyAction, registerCompanyAction } from '@/session-actions';
import { CrmFrame } from '../CrmFrame';

export const metadata = { title: 'Set up your company · EstateDesk CRM' };
export const dynamic = 'force-dynamic';

const ERRORS: Record<string, string> = {
  exists: 'A company with that name is already registered. Join it instead, or check the name.',
  not_found: 'That company cannot be joined right now. Ask your company admin.',
  choose: 'Choose your company from the list.',
  no_portal: 'That company does not use the CRM. Check the name with your company admin.',
};

/** After the first sign-in: register a new company with its package, or ask to join one. */
export default async function CrmRegister({ searchParams }: { searchParams: Promise<{ error?: string; mode?: string }> }) {
  const s = await getSession();
  if (s.state === 'signed_out') redirect('/crm/start');
  if (s.state !== 'no_company') redirect('/');
  await requireAgreement(s);
  const sp = await searchParams;
  const choice = await crmChoice();
  const join = sp.mode ? sp.mode === 'join' : choice === 'join';
  const picked = PACKAGES.find((p) => p.id === choice) ?? PACKAGES.find((p) => p.popular)!;
  const error = ERRORS[sp.error ?? ''];
  const list = join ? await joinableCompanies() : [];
  return (
    <CrmFrame>
      <h1>{join ? 'Join your company' : 'Set up your company'}</h1>
      <p>Signed in as {s.email}.</p>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      {join ? (
        <form action={joinCompanyAction}>
          <input type="hidden" name="from" value="crm" />
          <input type="hidden" name="portals" value="estatedesk" />
          <label>
            Company
            <select name="companyId" required defaultValue="">
              <option value="" disabled>
                {list.length ? 'Choose your company' : 'No companies to join yet'}
              </option>
              {list.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <button className="btn main" type="submit">
            Ask to join
          </button>
          <p>Your company admin approves you and sets your role.</p>
        </form>
      ) : (
        <form action={registerCompanyAction}>
          <input type="hidden" name="industry" value="realestate" />
          <label>
            Company name
            <input name="name" required minLength={2} maxLength={120} autoComplete="organization" />
          </label>
          <label>
            Your job title
            <input name="title" maxLength={100} placeholder="Owner" autoComplete="organization-title" />
          </label>
          <label>
            Country
            <select name="country" defaultValue="india">
              <option value="india">India (₹)</option>
              <option value="uk">United Kingdom (£)</option>
              <option value="abroad">Any other country ($)</option>
            </select>
          </label>
          <label>
            Time zone
            <select name="timezone" defaultValue="Asia/Kolkata">
              {['Asia/Kolkata', 'Asia/Dubai', 'Asia/Riyadh', 'Asia/Qatar', 'Asia/Singapore', 'Europe/London', 'America/New_York', 'Australia/Perth', 'UTC'].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <fieldset className="crm-pick">
            <legend>Package</legend>
            {PACKAGES.map((p) => (
              <label key={p.id}>
                <input type="radio" name="crmPackage" value={p.id} defaultChecked={p.id === picked.id} />
                <span>
                  {p.name}
                  <small>Up to {p.users} people</small>
                </span>
                <span>₹{p.yearly.toLocaleString('en-IN')} a year</span>
              </label>
            ))}
          </fieldset>
          <p>
            Nothing to pay now. SteelConnect360 checks your registration, then you have {TRIAL_DAYS} free days. GST is extra. Outside India we send you the price in your currency.
          </p>
          <button className="btn main" type="submit">
            Register company
          </button>
        </form>
      )}
      <p>
        <a href={`/crm/register?mode=${join ? 'new' : 'join'}`}>{join ? 'Register a new company instead' : 'My company already uses it'}</a> · <a href="/auth/sign-out">Sign out</a>
      </p>
    </CrmFrame>
  );
}
