'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { deskConfirmAction, deskSendAction, deskStatusAction } from '@/helpdesk/actions';
import { Composer, MessageList } from '@/helpdesk/Conversation';
import type { HelpMessage } from '@/helpdesk/data';

/** The conversation and reply box for Super Admin; checks for new messages every 20 seconds. */
export function DeskThread({ threadId, companyId, status, messages }: { threadId: string; companyId: string; status: 'open' | 'closed'; messages: HelpMessage[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const t = setInterval(() => router.refresh(), 20_000);
    return () => clearInterval(t);
  }, [router]);

  const setTo = async (to: 'open' | 'closed') => {
    setBusy(true);
    const r = await deskStatusAction(threadId, to);
    setBusy(false);
    if (r.ok) router.refresh();
    else setError(r.error);
  };

  return (
    <div className="o-panel flush o-hd-desk">
      <MessageList messages={messages} me="support" companyId={companyId} />
      <div className="o-hd-foot">
        {error && (
          <span className="o-hd-error" role="alert">
            {error}
          </span>
        )}
        {status === 'closed' ? (
          <button type="button" className="o-btn small" disabled={busy} onClick={() => void setTo('open')}>
            Reopen
          </button>
        ) : (
          <button type="button" className="o-btn small" disabled={busy} onClick={() => void setTo('closed')}>
            Mark as solved
          </button>
        )}
      </div>
      <Composer
        threadId={threadId}
        placeholder="Reply to the company admin. Attach screenshots or files if they help."
        send={(input) => deskSendAction({ ...input, threadId })}
        confirm={(t, ids) => deskConfirmAction(t, ids)}
        onSent={() => router.refresh()}
      />
    </div>
  );
}
