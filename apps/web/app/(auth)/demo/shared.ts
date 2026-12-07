import { NextResponse, type NextRequest } from 'next/server';

/**
 * The host the browser used. Behind Amplify/CloudFront the server's own URL is an internal one
 * (e.g. localhost), so the forwarded host is the one to trust, as in the sign-out route.
 */
function publicHost(req: NextRequest) {
  return req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? req.nextUrl.host;
}

function publicOrigin(req: NextRequest) {
  const proto = (req.headers.get('x-forwarded-proto') ?? req.nextUrl.protocol.replace(':', '')).split(',')[0].trim();
  return `${proto}://${publicHost(req).split(',')[0].trim()}`;
}

/** Same-site posts only (the forms on /demo); anything else is refused. */
export function sameSite(req: NextRequest) {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try {
    return new URL(origin).host === publicHost(req).split(',')[0].trim();
  } catch {
    return false;
  }
}

/** A plain 303 so the browser loads the next page fresh, with the cookie just set. */
export const go = (req: NextRequest, path: string) => NextResponse.redirect(new URL(path, publicOrigin(req)), 303);
