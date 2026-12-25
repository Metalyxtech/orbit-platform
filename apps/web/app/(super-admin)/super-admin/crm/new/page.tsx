import Link from 'next/link';
import { TRIAL_DAYS } from '@/billing/plans';
import { requireSuperAdminPage } from '../../data';
import { TIMEZONES } from '../../new-company';
import { NewCrmCompany } from './NewCrmCompany';

/** Super Admin > CRM > Add company: the client, its plan and its set-up options in one form. */
export default async function Page() {
  await requireSuperAdminPage();
  return (
    <>
      <header className="o-top">
        <span className="faint">
          <Link href="/super-admin/crm/companies">CRM companies</Link> /
        </span>
        <strong>Add company</strong>
      </header>
      <div className="o-page" style={{ maxWidth: 820 }}>
        <p className="muted" style={{ margin: 0 }}>For a client who contacted you. The CRM works for them straight away: their admin signs in with the email below.</p>
        <NewCrmCompany timezones={TIMEZONES} trialDays={TRIAL_DAYS} />
      </div>
    </>
  );
}
