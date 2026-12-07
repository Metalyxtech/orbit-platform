import { NextResponse, type NextRequest } from 'next/server';
import { publicHost, publicOrigin } from '@/http/public-origin';

/** Same-site posts only (the forms on /demo); anything else is refused. */
export function sameSite(req: NextRequest) {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try {
    return new URL(origin).host === publicHost(req);
  } catch {
    return false;
  }
}

/** A plain 303 so the browser loads the next page fresh, with the cookie just set. */
export const go = (req: NextRequest, path: string) => NextResponse.redirect(new URL(path, publicOrigin(req)), 303);
