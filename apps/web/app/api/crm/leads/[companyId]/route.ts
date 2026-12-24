import { NextResponse, type NextRequest } from 'next/server';
import { captureLead } from '@orbit/portal-crm/capture';

export const dynamic = 'force-dynamic';

/**
 * Leads from outside: website forms, Google Ads, Zapier, property portals. The company's lead key
 * comes as ?key=, the x-crm-key header, or Google's google_key field. JSON or form fields.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ companyId: string }> }) {
  const q = req.nextUrl.searchParams;
  const raw = await req.text();
  if (raw.length > 100_000) return NextResponse.json({ ok: false, error: 'Too large' }, { status: 413 });
  const type = req.headers.get('content-type') ?? '';
  let body: unknown;
  try {
    body = type.includes('multipart/form-data')
      ? Object.fromEntries(await new Response(raw, { headers: { 'content-type': type } }).formData())
      : type.includes('application/x-www-form-urlencoded')
        ? Object.fromEntries(new URLSearchParams(raw))
        : JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false, error: 'Send JSON or form fields' }, { status: 400 });
  }
  if (Array.isArray(body) && body.length === 1) body = body[0];
  if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ ok: false, error: 'Send one lead at a time' }, { status: 400 });
  const r = await captureLead((await params).companyId, q.get('key') ?? req.headers.get('x-crm-key'), body as Record<string, unknown>, q.get('source')?.slice(0, 60) ?? null);
  return NextResponse.json(r.body, { status: r.status });
}
