import { CompanyPeople } from '../../../../companies/access-pages';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <CompanyPeople id={(await params).id} crm={true} />;
}
