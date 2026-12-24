'use server';
import { headers } from 'next/headers';
import { submitEnquiry } from '@orbit/portal-crm/capture';

export type EnquiryState = { ok: boolean; error?: string } | null;

export async function enquireAction(companyId: string, _prev: EnquiryState, form: FormData): Promise<EnquiryState> {
  const v = (k: string) => String(form.get(k) ?? '');
  // Honeypot: people never see this field, bots fill it in. Pretend it worked.
  if (v('website')) return { ok: true };
  const ip = ((await headers()).get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
  return submitEnquiry(companyId, ip, { name: v('name'), phone: v('phone'), email: v('email') || undefined, project: v('project') || undefined, requirement: v('requirement') || undefined });
}
