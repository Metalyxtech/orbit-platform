import { CompanyPeople } from '../../access-pages';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <CompanyPeople id={(await params).id} crm={false} />;
}
