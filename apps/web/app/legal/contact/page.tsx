import { CONTACT } from '@/legal/policies';
import { PublicLegal } from '../PublicLegal';

export const metadata = { title: 'SteelConnect360 Contact us' };

export default function Page() {
  return <PublicLegal doc={CONTACT} />;
}
