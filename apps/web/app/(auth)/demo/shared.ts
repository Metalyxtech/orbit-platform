import { NextResponse, type NextRequest } from 'next/server';

/** Same-site posts only (the forms on /demo); anything else is refused. */
export function sameSite(req: NextRequest) {
  const origin = req.headers.get('origin');
  return !origin || origin === req.nextUrl.origin;
}

/** A plain 303 so the browser loads the next page fresh, with the cookie just set. */
export const go = (req: NextRequest, path: string) => NextResponse.redirect(new URL(path, req.nextUrl.origin), 303);
