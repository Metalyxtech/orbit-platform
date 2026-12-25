import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getSession, query } from '@orbit/core/next';
import { personAccess } from '@/company-admin/access';
import { PersonEditor } from '@/company-admin/PersonEditor';
import { removePersonAction, savePersonAccessAction } from '../../actions';

export const dynamic = 'force-dynamic';

/** Company admin > People and portals > one person: details, portals, projects and sites. */
export default async function PersonPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await getSession();
  if (s.state !== 'ok' || s.ctx.role !== 'company_admin') redirect('/manage');
  const d = await query((tx, ctx) => personAccess(tx, ctx, id));
  if (!d) notFound();
  return (
    <>
      <header className="o-top">
        <span className="faint"><Link href="/manage/company/people">People and portals</Link> /</span>
        <strong>{d.person.name}</strong>
      </header>
      <div className="o-page">
        <PersonEditor d={d} self={id === s.ctx.membershipId} company={s.ctx.companyName} leadsHref={`/estatedesk/leads?owner=${id}`} save={savePersonAccessAction} remove={removePersonAction.bind(null, id)} />
      </div>
    </>
  );
}
