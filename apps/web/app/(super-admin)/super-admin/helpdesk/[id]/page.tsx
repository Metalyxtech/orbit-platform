import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { Chip } from '@orbit/ui';
import { getDb } from '@orbit/core/next';
import { withTenant } from '@orbit/db';
import { asSuperAdmin } from '@/activity/platform';
import { markRead, threadDetail } from '@/helpdesk/data';
import { enterCompanyAction } from '@/support-actions';
import { requireSuperAdminPage } from '../../data';
import { DeskThread } from './DeskThread';

export const dynamic = 'force-dynamic';

/** Super Admin > Helpdesk > one conversation: the messages, files and the reply box. */
export default async function HelpdeskThread({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireSuperAdminPage();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const detail = await asSuperAdmin(me.userId, (tx) => threadDetail(tx, id));
  if (!detail) notFound();
  const t = detail.thread;
  // Opened: nothing unread for SteelConnect360 (written in the company's own scope).
  if (t.supportUnread > 0) await withTenant(await getDb(), { companyId: t.companyId, userId: me.userId }, (tx) => markRead(tx, t.companyId, t.id, 'support'));

  return (
    <>
      <header className="o-top">
        <Link href="/super-admin/helpdesk">Helpdesk</Link>
        <span className="faint"> / </span>
        <Link href={`/super-admin/helpdesk?company=${t.companyId}&view=all`}>{t.company}</Link>
      </header>
      <div className="o-page">
        <div className="o-page-head">
          <div>
            <h1>{t.subject}</h1>
            <p>
              <strong>{t.company}</strong> · asked by {t.createdName} · {t.messageCount} message{t.messageCount === 1 ? '' : 's'}{' '}
              {t.status === 'closed' ? <Chip tone="ok">Solved</Chip> : t.lastFrom === 'company' ? <Chip tone="hivis">Needs reply</Chip> : <Chip tone="steel">Waiting on customer</Chip>}
            </p>
          </div>
          <div className="o-row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <Link className="o-btn small" href={`/super-admin/companies/${t.companyId}`}>
              Company page
            </Link>
            <form action={enterCompanyAction.bind(null, t.companyId)}>
              <button className="o-btn small" type="submit" title="Open the company with company admin access to see what they see">
                Enter company as admin
              </button>
            </form>
          </div>
        </div>
        <DeskThread threadId={t.id} companyId={t.companyId} status={t.status as 'open' | 'closed'} messages={detail.messages} />
      </div>
    </>
  );
}
