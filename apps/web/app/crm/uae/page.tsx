import type { Metadata } from 'next';
import { Landing } from '@orbit/portal-crm/landing';
import { TRIAL_DAYS } from '@/billing/plans';
import { PolicyLinks } from '@/legal/PolicyLinks';

export const metadata: Metadata = { title: 'EstateDesk CRM for UAE developers and brokerages', description: 'Leads from Bayut, Property Finder and Dubizzle, viewings, units, bookings and payments, priced in AED.' };

/** The CRM's landing page for the UAE. */
export default function CrmUae() {
  return <Landing market="uae" trialDays={TRIAL_DAYS} legal={<PolicyLinks />} />;
}
