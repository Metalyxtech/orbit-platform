import { notFound } from 'next/navigation';
import { enquiryPage } from '@orbit/portal-crm/capture';
import { EnquiryForm } from './EnquiryForm';

export const metadata = { title: 'Enquire', robots: { index: false } };
export const dynamic = 'force-dynamic';

/** A company's public enquiry page: every answer becomes a lead in its CRM. */
export default async function Enquiry({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const page = await enquiryPage(companyId);
  if (!page) notFound();
  return (
    <main className="crm-site" style={{ display: 'grid', justifyItems: 'center', padding: '48px 24px' }}>
      <div className="crm-box">
        <p>{page.company}</p>
        <h1>Tell us what you are looking for</h1>
        <EnquiryForm companyId={companyId} company={page.company} projects={page.projects} />
      </div>
    </main>
  );
}
