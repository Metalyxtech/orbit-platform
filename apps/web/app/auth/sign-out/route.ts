import { NextResponse, type NextRequest } from 'next/server';
import { signOutUrl } from '@orbit/core/next';
import { publicHost, publicOrigin } from '@/http/public-origin';

/**
 * Sign-out is a same-origin POST, so another site cannot sign people out with a link or image.
 * Clear-Site-Data also drops the service worker cache and IndexedDB drafts, which matters on
 * shared site tablets: the next person cannot open the previous person's cached pages offline.
 */
export async function POST(req: NextRequest) {
  const origin = req.headers.get('origin');
  if (origin && new URL(origin).host !== publicHost(req)) return new NextResponse('Forbidden', { status: 403 });
  const url = await signOutUrl();
  // Relative targets (/sign-in, /demo) are built from the public host: behind Amplify the
  // server's own origin is an internal address the browser cannot open.
  const res = NextResponse.redirect(url.startsWith('http') ? url : new URL(url, publicOrigin(req)), 303);
  res.headers.set('Clear-Site-Data', '"cache", "storage"');
  return res;
}

/** Old links and bookmarks: go home without signing out. */
export function GET(req: NextRequest) {
  return NextResponse.redirect(new URL('/', publicOrigin(req)));
}
