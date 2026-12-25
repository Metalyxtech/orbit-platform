import { CompanyPerson } from '../../../../../companies/access-pages';

export default async function Page({ params }: { params: Promise<{ id: string; member: string }> }) {
  const { id, member } = await params;
  return <CompanyPerson id={id} member={member} crm={true} />;
}
