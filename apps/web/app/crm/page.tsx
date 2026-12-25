import type { Metadata } from 'next';
import { Landing } from '@orbit/portal-crm/landing';
import { TRIAL_DAYS } from '@/billing/plans';
import { PolicyLinks } from '@/legal/PolicyLinks';

export const metadata: Metadata = { title: 'EstateDesk CRM for builders and property sales', description: 'Leads, site visits, units, bookings and payments for builders and property sales teams.' };

/** Public landing page of the separate CRM. */
export default function Crm() {
  return <Landing trialDays={TRIAL_DAYS} legal={<PolicyLinks />} />;
}
