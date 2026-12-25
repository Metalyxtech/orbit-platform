'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { Icon, menuIcon } from '@orbit/ui';

type Badges = { requests: number; payments: number; custom: number; helpdesk: number };
type Item = { href: string; label: string; badge?: keyof Badges; also?: string; exact?: boolean };
const HINT: Record<keyof Badges, string> = { requests: 'Waiting for approval', payments: 'New payment confirmations', custom: 'New custom requests and approved prices', helpdesk: 'Conversations waiting for a reply' };

const MAIN: Item[] = [
  { href: '/super-admin/helpdesk', label: 'Helpdesk', badge: 'helpdesk' },
  { href: '/super-admin/requests', label: 'Requests', badge: 'requests' },
  { href: '/super-admin', label: 'Companies', exact: true, also: '/super-admin/companies' },
  { href: '/super-admin/subscriptions', label: 'Subscriptions', badge: 'payments' },
  { href: '/super-admin/invoicing', label: 'Invoicing' },
  { href: '/super-admin/people', label: 'People' },
  { href: '/super-admin/activity', label: 'Activity' },
  { href: '/super-admin/agreements', label: 'Agreements' },
  { href: '/super-admin/custom', label: 'Custom work', badge: 'custom' },
  { href: '/super-admin/demo', label: 'Demo space' },
];
const CRM: Item[] = [
  { href: '/super-admin/crm', label: 'Overview', exact: true },
  { href: '/super-admin/crm/companies', label: 'Companies' },
  { href: '/super-admin/crm/sites', label: 'Property sites' },
  { href: '/super-admin/crm/new', label: 'Add company' },
];
/** The same for both products, so they stay in one place. */
const SHARED = MAIN.filter((i) => ['Helpdesk', 'Requests', 'Subscriptions', 'Invoicing', 'Custom work'].includes(i.label));

function Items({ items, badges, path }: { items: Item[]; badges: Badges; path: string }) {
  return (
    <nav className="o-nav">
      {items.map((i) => (
        <Link key={i.href} href={i.href} aria-current={(i.exact ? path === i.href : path.startsWith(i.href)) || (i.also && path.startsWith(i.also)) ? 'page' : undefined}>
          <Icon name={menuIcon(i.label)} />
          <span>{i.label}</span>
          {i.badge && badges[i.badge] > 0 ? (
            <span className="o-badge" title={HINT[i.badge]}>
              {badges[i.badge]}
            </span>
          ) : null}
        </Link>
      ))}
    </nav>
  );
}

/** Super Admin's frame: two workspaces, SteelConnect360 and EstateDesk CRM, each with its own menu and colour. */
export function SuperShell({ badges, foot, children }: { badges: Badges; foot: ReactNode; children: ReactNode }) {
  const path = usePathname();
  const crm = path === '/super-admin/crm' || path.startsWith('/super-admin/crm/');
  return (
    <div className={crm ? 'crm-theme' : undefined} style={{ display: 'contents' }}>
      <div className="o-shell">
        <aside className="o-side">
          <div className="o-brand">
            <div className="o-brand-mark" aria-hidden />
            <div>
              <div className="o-brand-name">{crm ? 'EstateDesk CRM' : 'SteelConnect360'}</div>
              <div className="o-brand-co">Super Admin</div>
            </div>
          </div>
          <nav className="sa-switch" aria-label="Product">
            <Link href="/super-admin" aria-current={crm ? undefined : 'true'}>
              Manufacturing
            </Link>
            <Link href="/super-admin/crm" aria-current={crm ? 'true' : undefined}>
              CRM
            </Link>
          </nav>
          <div className="o-nav-title">{crm ? 'CRM clients' : 'Platform'}</div>
          <Items items={crm ? CRM : MAIN} badges={badges} path={path} />
          {crm && (
            <>
              <div className="o-nav-title">Both products</div>
              <Items items={SHARED} badges={badges} path={path} />
            </>
          )}
          {foot}
        </aside>
        <div className="o-main">{children}</div>
      </div>
    </div>
  );
}
