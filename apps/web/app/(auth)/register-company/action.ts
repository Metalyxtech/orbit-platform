'use server';
import { sql } from 'drizzle-orm';
import { headers } from 'next/headers';
import { z } from 'zod';
import { newEvent, type EmailIntent } from '@orbit/core/events';
import { getDb } from '@orbit/core/next';
import { sendWithoutOutbox } from '@orbit/core/outbox';
import { users } from '@orbit/db';

// "Register your company" from the sign-in page. A new company is set up by the Metalyx team, so
// this only collects the contact details: they go to info@metalyxtech.com (APP_REGISTER_EMAIL
// overrides it) and the person gets a short thank-you. An email that already belongs to someone on
// SteelConnect360 (signed up, or set up by a company admin) is told to sign in instead.

export type RegisterState = { status: 'idle' | 'sent' | 'error' | 'exists'; message?: string; email?: string; fields?: Record<string, string> };

const input = z.object({
  company: z.string().trim().min(2, 'Enter your company name.').max(120),
  name: z.string().trim().max(80).optional(),
  email: z.string().trim().toLowerCase().email('Enter a valid work email.').max(200),
  phone: z
    .string()
    .trim()
    .min(1, 'Enter your phone number.')
    .max(30)
    .regex(/^\+?[0-9 ()\-.]{6,30}$/, 'Enter a valid phone number.'),
  size: z.string().trim().max(20).optional(),
  message: z.string().trim().max(600).optional(),
});

const REGISTER_TO = () => (process.env.APP_REGISTER_EMAIL ?? 'info@metalyxtech.com').split(',').map((s) => s.trim()).filter(Boolean);

// Best effort, per server instance: stops one visitor from flooding the inbox.
const hits = new Map<string, number[]>();
function tooMany(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > max;
}

const text = (v: FormDataEntryValue | null) => (typeof v === 'string' && v.trim() ? v : undefined);

/** True when this email already belongs to someone on SteelConnect360. */
async function alreadyRegistered(email: string) {
  const db = await getDb();
  const [row] = await db.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${email}`).limit(1);
  return !!row;
}

export async function registerCompanyAction(_prev: RegisterState, form: FormData): Promise<RegisterState> {
  const fields = Object.fromEntries(['company', 'name', 'email', 'phone', 'size', 'message'].map((k) => [k, String(form.get(k) ?? '')]));
  // Honeypot: people never see this field, bots fill it in. Pretend it worked.
  if (text(form.get('hp_trap_9x'))) return { status: 'sent' };

  const parsed = input.safeParse({
    company: form.get('company') ?? '',
    name: text(form.get('name')),
    email: form.get('email') ?? '',
    phone: form.get('phone') ?? '',
    size: text(form.get('size')),
    message: text(form.get('message')),
  });
  if (!parsed.success) return { status: 'error', message: parsed.error.issues[0]?.message ?? 'Check the form.', fields };
  const d = parsed.data;

  try {
    if (await alreadyRegistered(d.email)) {
      return { status: 'exists', email: d.email, message: 'This email is already registered on SteelConnect360. Sign in with it, or ask your company admin if you cannot get in.', fields };
    }
  } catch (err) {
    console.error('[register-company] lookup failed', err);
    return { status: 'error', message: 'We could not check this email just now. Please try again in a minute.', fields };
  }

  const h = await headers();
  const ip = (h.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
  if (tooMany(`ip:${ip}`, 5, 60 * 60 * 1000) || tooMany(`to:${d.email}`, 3, 24 * 60 * 60 * 1000)) {
    return { status: 'error', message: 'We already received a request from here. Our team will contact you soon.', fields };
  }

  const props = { company: d.company, name: d.name, email: d.email, phone: d.phone, size: d.size, message: d.message };
  const intents: EmailIntent[] = [
    { to: REGISTER_TO(), template: 'company_register', props },
    { to: [d.email], template: 'company_register_ack', props },
  ];
  const requestId = h.get('x-request-id') ?? crypto.randomUUID();
  const events = intents.map((email) => newEvent('lead.company_register', { companyId: 'platform', companyStage: 'live', requestId }, { email }));
  try {
    if (!(await sendWithoutOutbox(events))) {
      // Local development without AWS: show what would have been sent.
      console.info('[register-company] no APP_SQS_EVENTS_URL; email not sent', JSON.stringify(events.map((e) => ({ to: e.data.email?.to, template: e.data.email?.template }))));
    }
  } catch (err) {
    console.error('[register-company] send failed', err);
    return { status: 'error', message: 'We could not send your request just now. Please try again in a minute.', fields };
  }
  return { status: 'sent', email: d.email };
}
