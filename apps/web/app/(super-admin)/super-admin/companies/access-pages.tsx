import { eq } from 'drizzle-orm';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { companyIndustry, type SessionContext } from '@orbit/core';
import { getDb } from '@orbit/core/next';
import { companies, withTenant, type Tx } from '@orbit/db';
import { peopleWithAccess, personAccess } from '@/company-admin/access';
import { PeopleList } from '@/company-admin/PeopleList';
import { PersonEditor } from '@/company-admin/PersonEditor';
import { removeMemberAction, saveCompanyManyAction, saveCompanyPersonAction } from '../actions';
import { requireSuperAdminPage } from '../data';
import { GoTo } from '../GoTo';

// Super Admin > a company > People and access: the same list and person page the company admin has.
// CRM clients open it inside the CRM menu.

const NOBODY = '00000000-0000-0000-0000-000000000000';

async function load<T>(rawId: string, crm: boolean, fn: (tx: Tx, ctx: SessionContext) => Promise<T>) {
  const me = await requireSuperAdminPage();
  const id = z.uuid().safeParse(rawId);
  if (!id.success) notFound();
  const db = await getDb();
  const [c] = await db.select().from(companies).where(eq(companies.id, id.data));
  if (!c) notFound();
  const ctx = { userId: NOBODY, email: '', name: 'SteelConnect360', isSuperAdmin: true, companyId: c.id, companyName: c.name, companyStage: c.stage, timezone: c.timezone, membershipId: NOBODY, role: 'company_admin', title: null, requestId: '' } as SessionContext;
  return withTenant(db, { companyId: c.id, userId: me.userId }, async (tx) => {
    const isCrm = (await companyIndustry(tx, c.id)) === 'realestate';
    return { c, base: `/super-admin/${isCrm ? 'crm/' : ''}companies/${c.id}`, elsewhere: isCrm !== crm, data: await fn(tx, ctx) };
  });
}

const NotActive = ({ name }: { name: string }) => <div className="o-banner">{name} is not active, so nothing can be saved here. Approve or unblock the company first.</div>;

export async function CompanyPeople({ id, crm }: { id: string; crm: boolean }) {
  const { c, base, elsewhere, data } = await load(id, crm, peopleWithAccess);
  if (elsewhere) return <GoTo href={`${base}/people`} />;
  return (
    <>
      <header className="o-top">
        <span className="faint"><Link href={base}>{c.name}</Link> /</span>
        <strong>People and access</strong>
      </header>
      <div className="o-page">
        <div className="o-page-head"><div><h1>People and access</h1><p>Who works at {c.name}, which portals they open, and the projects and sites they work on. Open a person, or tick several to change them together.</p></div></div>
        {c.status !== 'active' && <NotActive name={c.name} />}
        <PeopleList data={data.data} choices={data.choices} people={data.data.people} me="" crew={false} base={`${base}/people`} saveMany={saveCompanyManyAction.bind(null, c.id)} />
      </div>
    </>
  );
}

export async function CompanyPerson({ id, member, crm }: { id: string; member: string; crm: boolean }) {
  const { c, base, elsewhere, data: d } = await load(id, crm, (tx, ctx) => personAccess(tx, ctx, member));
  if (!d) notFound();
  if (elsewhere) return <GoTo href={`${base}/people/${member}`} />;
  return (
    <>
      <header className="o-top">
        <span className="faint"><Link href={base}>{c.name}</Link> / <Link href={`${base}/people`}>People and access</Link> /</span>
        <strong>{d.person.name}</strong>
      </header>
      <div className="o-page">
        {c.status !== 'active' && <NotActive name={c.name} />}
        <PersonEditor d={d} self={false} company={c.name} save={saveCompanyPersonAction.bind(null, c.id)} remove={removeMemberAction.bind(null, c.id, member)} />
      </div>
    </>
  );
}
