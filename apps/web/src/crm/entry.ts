import { cookies } from 'next/headers';
import { packageOf } from '@orbit/portal-crm/packages';

// The CRM has its own front door (/crm). What the visitor chose there is kept in a cookie across
// the sign-in, so they come back to the CRM's own registration page with their package picked.

/** Manufacturing, Production or CRM, chosen on /start and remembered in this browser. */
export const KIND_COOKIE = 'orbit_kind';
const CRM_COOKIE = 'orbit_crm';
const known = (v: unknown) => (v === 'join' || v === 'signin' ? v : packageOf(v)?.id);

/** Remembers a CRM sign-in for an hour; a normal sign-in forgets it. */
export async function rememberCrm(choice: string | null) {
  const jar = await cookies();
  const v = known(choice);
  if (v) jar.set(CRM_COOKIE, v, { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 3600 });
  else jar.delete(CRM_COOKIE);
}
/** 'join', 'signin' or a package id; undefined for people who did not come through the CRM. */
export const crmChoice = async () => known((await cookies()).get(CRM_COOKIE)?.value);
