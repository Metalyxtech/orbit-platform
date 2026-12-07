import { REFUNDS } from '@/legal/policies';
import { PublicLegal } from '../PublicLegal';

export const metadata = { title: 'SteelConnect360 Cancellation and Refund Policy' };

export default function Page() {
  return <PublicLegal doc={REFUNDS} />;
}
