import { NextResponse, type NextRequest } from 'next/server';
import { verifyWebhook, whatsappEvent, type Result } from '@orbit/portal-crm/capture';

export const dynamic = 'force-dynamic';
type Props = { params: Promise<{ companyId: string }> };
const send = (r: Result) => (typeof r.body === 'string' ? new NextResponse(r.body, { status: r.status, headers: { 'content-type': 'text/plain' } }) : NextResponse.json(r.body, { status: r.status }));

/** Meta checks the address once, when it is saved in the WhatsApp settings. */
export async function GET(req: NextRequest, { params }: Props) {
  const q = req.nextUrl.searchParams;
  return send(await verifyWebhook((await params).companyId, q.get('hub.mode'), q.get('hub.verify_token'), q.get('hub.challenge')));
}
/** Messages and delivery updates, signed by Meta with the company's app secret. */
export async function POST(req: NextRequest, { params }: Props) {
  return send(await whatsappEvent((await params).companyId, await req.text(), req.headers.get('x-hub-signature-256')));
}
