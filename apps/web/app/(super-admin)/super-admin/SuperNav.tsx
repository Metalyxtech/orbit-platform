'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon, menuIcon } from '@orbit/ui';

const items = [
  { href: '/super-admin/helpdesk', label: 'Helpdesk' },
  { href: '/super-admin/requests', label: 'Requests' },
  { href: '/super-admin', label: 'Companies' },
  { href: '/super-admin/subscriptions', label: 'Subscriptions' },
  { href: '/super-admin/invoicing', label: 'Invoicing' },
  { href: '/super-admin/people', label: 'People' },
  { href: '/super-admin/activity', label: 'Activity' },
  { href: '/super-admin/agreements', label: 'Agreements' },
  { href: '/super-admin/custom', label: 'Custom work' },
  { href: '/super-admin/demo', label: 'Demo space' },
];

export function SuperNav({ requests, payments = 0, custom = 0, helpdesk = 0 }: { requests: number; payments?: number; custom?: number; helpdesk?: number }) {
  const pathname = usePathname();
  const active = (href: string) =>
    href === '/super-admin' ? pathname === href || pathname.startsWith('/super-admin/companies') : pathname.startsWith(href);
  return (
    <nav className="o-nav">
      {items.map((i) => (
        <Link key={i.href} href={i.href} aria-current={active(i.href) ? 'page' : undefined}>
          <Icon name={menuIcon(i.label)} />
          <span>{i.label}</span>
          {i.href.endsWith('/helpdesk') && helpdesk > 0 ? (
            <span className="o-badge" title="Conversations waiting for a reply">
              {helpdesk}
            </span>
          ) : null}
          {i.href.endsWith('/requests') && requests > 0 ? <span className="o-badge">{requests}</span> : null}
          {i.href.endsWith('/custom') && custom > 0 ? (
            <span className="o-badge" title="New custom requests and approved prices">
              {custom}
            </span>
          ) : null}
          {i.href.endsWith('/subscriptions') && payments > 0 ? (
            <span className="o-badge" title="New payment confirmations">
              {payments}
            </span>
          ) : null}
        </Link>
      ))}
    </nav>
  );
}
