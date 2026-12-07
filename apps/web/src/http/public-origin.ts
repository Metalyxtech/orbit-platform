import type { NextRequest } from 'next/server';

/**
 * The host the browser used. Behind Amplify/CloudFront the server's own URL is an internal one
 * (e.g. localhost), so redirects must be built from the forwarded host instead.
 */
export function publicHost(req: NextRequest) {
  return (req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? req.nextUrl.host).split(',')[0].trim();
}

export function publicOrigin(req: NextRequest) {
  const proto = (req.headers.get('x-forwarded-proto') ?? req.nextUrl.protocol.replace(':', '')).split(',')[0].trim();
  return `${proto}://${publicHost(req)}`;
}
