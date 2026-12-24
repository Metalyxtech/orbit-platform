import { NextResponse, type NextRequest } from 'next/server';
import { captureLead } from '@orbit/portal-crm/capture';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ companyId: string }> };
const fail = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status });

/**
 * Leads from outside: website forms, Google Ads, Zapier, property sites. The key comes as ?key=, the
 * x-crm-key header, or Google's google_key field. JSON or form fields; one lead or a list.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const raw = await req.text();
  if (raw.length > 500_000) return fail(413, 'Too large');
  const type = req.headers.get('content-type') ?? '';
  let body: unknown;
  try {
    body = !raw.trim()
      ? {}
      : type.includes('multipart/form-data')
        ? Object.fromEntries(await new Response(raw, { headers: { 'content-type': type } }).formData())
        : type.includes('application/x-www-form-urlencoded')
          ? Object.fromEntries(new URLSearchParams(raw))
          : JSON.parse(raw);
  } catch {
    return fail(400, 'Send JSON or form fields');
  }
  // Some sites post with everything in the address and nothing in the body.
  if (body && typeof body === 'object' && !Array.isArray(body) && !Object.keys(body).length) body = fields(req);
  return save(req, (await params).companyId, body);
}

/** Some property sites send a lead as an ordinary address: ?key=…&name=…&phone=… */
export async function GET(req: NextRequest, { params }: Params) {
  return save(req, (await params).companyId, fields(req));
}

const fields = (req: NextRequest) => {
  const { key: _key, source: _source, ...rest } = Object.fromEntries(req.nextUrl.searchParams);
  return rest;
};
async function save(req: NextRequest, companyId: string, body: unknown) {
  if (!body || typeof body !== 'object') return fail(400, 'Send JSON or form fields');
  const q = req.nextUrl.searchParams;
  const r = await captureLead(companyId, q.get('key') ?? req.headers.get('x-crm-key'), body, q.get('source')?.slice(0, 60) ?? null);
  return NextResponse.json(r.body, { status: r.status, headers: { 'cache-control': 'no-store' } });
}
