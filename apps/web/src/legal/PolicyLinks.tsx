import Link from 'next/link';

/** Every public policy page, in one place (footers of sign-in, pricing, billing and legal pages). */
export const POLICY_PAGES = [
  { href: '/legal/terms', label: 'Terms and Conditions' },
  { href: '/legal/privacy', label: 'Privacy Policy' },
  { href: '/legal/refunds', label: 'Cancellation and Refunds' },
  { href: '/legal/delivery', label: 'Shipping and Delivery' },
  { href: '/legal/contact', label: 'Contact us' },
] as const;

export function PolicyLinks({ newTab }: { newTab?: boolean }) {
  return (
    <>
      {POLICY_PAGES.map((p, i) => (
        <span key={p.href}>
          {i > 0 && ' · '}
          <Link href={p.href} {...(newTab ? { target: '_blank', rel: 'noreferrer' } : {})}>
            {p.label}
          </Link>
        </span>
      ))}
    </>
  );
}
