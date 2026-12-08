import { NextResponse, type NextRequest } from 'next/server';

/**
 * One address for the app: pages opened on the Amplify address (main.xxxx.amplifyapp.com) move to
 * APP_BASE_URL (www.steelconnect360.com). Sign-in returns there, and Razorpay only takes payments
 * from the registered website, so both fail on the Amplify address. API calls (webhooks, timers)
 * are left alone so nothing posting to the old address breaks.
 */
export function middleware(req: NextRequest) {
  const base = process.env.APP_BASE_URL;
  if (!base || (req.method !== 'GET' && req.method !== 'HEAD')) return NextResponse.next();
  const host = (req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? '').split(',')[0].trim().toLowerCase();
  let target: URL;
  try {
    target = new URL(base);
  } catch {
    return NextResponse.next();
  }
  if (!host.endsWith('.amplifyapp.com') || target.host.toLowerCase() === host) return NextResponse.next();
  const to = new URL(req.nextUrl.pathname + req.nextUrl.search, target.origin);
  return NextResponse.redirect(to, 308);
}

// Pages only: not API routes, Next.js files or the favicon.
export const config = { matcher: ['/((?!api/|_next/|favicon.ico).*)'] };
