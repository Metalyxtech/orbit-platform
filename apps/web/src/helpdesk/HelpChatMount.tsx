import { getSession, query } from '@orbit/core/next';
import { HelpChat } from './HelpChat';
import { companyUnread } from './data';

/** The help chat button for company admins (not while a Super Admin is inside the company). */
export async function HelpChatMount() {
  const s = await getSession();
  if (s.state !== 'ok' || s.ctx.role !== 'company_admin' || s.ctx.support) return null;
  let unread = 0;
  try {
    unread = await query((tx, ctx) => companyUnread(tx, ctx.companyId));
  } catch {
    // Before migration 0051 the chat still shows; it reports the error when opened.
  }
  return <HelpChat initialUnread={unread} />;
}
