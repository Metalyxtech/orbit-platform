import { DELIVERY } from '@/legal/policies';
import { PublicLegal } from '../PublicLegal';

export const metadata = { title: 'SteelConnect360 Shipping and Delivery Policy' };

export default function Page() {
  return <PublicLegal doc={DELIVERY} />;
}
