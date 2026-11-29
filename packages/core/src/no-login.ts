// Workers who don't sign in (a supervisor enters their timesheet). Every person needs a users row,
// and users.email is required and unique, so they get a placeholder address on the reserved
// .invalid domain (RFC 2606): it can never receive mail or match a real sign-in. Emails to it are
// dropped by the notifier. A company admin can later give them a real email, and with it a login.

export const NO_LOGIN_DOMAIN = 'no-login.invalid';

/** A unique placeholder email for a worker without a login. */
export const noLoginEmail = (id: string) => `worker-${id}@${NO_LOGIN_DOMAIN}`;

/** The WorkOS id stored until the worker is given a login. */
export const noLoginWorkosId = (id: string) => `nologin|${id}`;

/** True for a worker without a login (their email is only a placeholder). */
export const isNoLogin = (email: string | null | undefined) => !!email && email.toLowerCase().endsWith(`@${NO_LOGIN_DOMAIN}`);

/** The email to show: the real one, or "No login" for a worker without one. */
export const shownEmail = (email: string | null | undefined) => (isNoLogin(email) ? 'No login' : (email ?? ''));

/**
 * Workers without a login cost less: this many share one paid seat (each is a quarter of a seat).
 * The price for them is changed here only; billing and every screen read it from here.
 */
export const CREW_PER_SEAT = 4;
