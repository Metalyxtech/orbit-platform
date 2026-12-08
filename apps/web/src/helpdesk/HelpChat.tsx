'use client';
import { useCallback, useEffect, useState } from 'react';
import { Icon } from '@orbit/ui';
import { helpConfirmAction, helpOpenAction, helpPollAction, helpSendAction, helpStatusAction } from './actions';
import { Composer, MessageList } from './Conversation';
import type { ThreadDetail, ThreadRow } from './data';
import { BILLING_CONTACT } from '@/legal/documents';

/** Billing questions go by email, not the chat. */
function BillingNote() {
  return (
    <p className="o-hd-billing">
      <strong>Billing or payment issue?</strong> Email{' '}
      <a href={`mailto:${BILLING_CONTACT}?subject=${encodeURIComponent('SteelConnect360 billing')}`}>{BILLING_CONTACT}</a> with your company name and the payment
      reference.
    </p>
  );
}

// Company admin's help chat: a button at the bottom right of every page. Conversations with
// SteelConnect360 support, new questions with files, replies. Polls for replies (every 20 seconds
// while open, every 2 minutes for the badge while closed).

const ago = (d: Date | string) => {
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  return new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
};

export function HelpChat({ initialUnread = 0 }: { initialUnread?: number }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'list' | 'new' | string>('list');
  const [threads, setThreads] = useState<ThreadRow[] | null>(null);
  const [unread, setUnread] = useState(initialUnread);
  const [detail, setDetail] = useState<ThreadDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const poll = useCallback(async () => {
    const r = await helpPollAction();
    if (r.ok) {
      setThreads(r.data.threads);
      setUnread(r.data.unread);
    } else setError(r.error);
  }, []);

  const openThread = useCallback(async (id: string) => {
    setView(id);
    const r = await helpOpenAction(id);
    if (r.ok) setDetail(r.data);
    else setError(r.error);
  }, []);

  // Badge while closed (slow), list and the open conversation while open (quicker).
  useEffect(() => {
    if (!open) {
      const t = setInterval(() => void poll(), 120_000);
      return () => clearInterval(t);
    }
    void poll();
    const t = setInterval(() => {
      void poll();
      if (view !== 'list' && view !== 'new') void helpOpenAction(view).then((r) => r.ok && setDetail(r.data));
    }, 20_000);
    return () => clearInterval(t);
  }, [open, view, poll]);

  const thread = view !== 'list' && view !== 'new' ? detail : null;

  return (
    <>
      <button
        type="button"
        className={`o-hd-fab ${open ? 'on' : ''}`}
        aria-label={open ? 'Close help chat' : `Help and support${unread ? `: ${unread} new` : ''}`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Icon name="chat" size={22} />
        <span className="o-hd-fab-label">Help</span>
        {unread > 0 && !open && <span className="o-hd-fab-badge">{unread}</span>}
      </button>
      {open && (
        <section className="o-hd-panel" role="dialog" aria-label="Help and support">
          <header className="o-hd-head">
            {view !== 'list' && (
              <button type="button" className="o-hd-back" aria-label="Back to conversations" onClick={() => (setView('list'), setDetail(null), void poll())}>
                <Icon name="left" size={16} />
              </button>
            )}
            <div style={{ flex: 1, minWidth: 0 }}>
              <strong className="o-hd-title">{thread ? thread.thread.subject : view === 'new' ? 'New question' : 'SteelConnect360 Support'}</strong>
              <div className="o-hd-sub">{thread ? (thread.thread.status === 'closed' ? 'Solved' : 'Open') : 'Ask about setup, approvals or any problem. Attach screenshots or files.'}</div>
            </div>
            <button type="button" className="o-hd-back" aria-label="Close" onClick={() => setOpen(false)}>
              ×
            </button>
          </header>

          {error && (
            <div className="o-hd-error" role="alert" style={{ margin: 12 }}>
              {error}
            </div>
          )}

          {view === 'list' && (
            <div className="o-hd-list">
              <button type="button" className="o-btn primary o-hd-new" onClick={() => setView('new')}>
                <Icon name="plus" size={14} /> Ask a new question
              </button>
              <BillingNote />
              {threads === null && <p className="faint o-hd-empty">Loading…</p>}
              {threads?.length === 0 && <p className="faint o-hd-empty">No conversations yet. Ask us anything; we reply here.</p>}
              {threads?.map((t) => (
                <button key={t.id} type="button" className={`o-hd-row ${t.companyUnread ? 'unread' : ''}`} onClick={() => void openThread(t.id)}>
                  <span className="o-hd-row-top">
                    <strong>{t.subject}</strong>
                    <span className="faint">{ago(t.lastMessageAt)}</span>
                  </span>
                  <span className="o-hd-row-bottom">
                    <span className="o-hd-prev">
                      {t.lastFrom === 'support' ? 'Support: ' : 'You: '}
                      {t.lastPreview}
                    </span>
                    {t.companyUnread > 0 ? <span className="o-hd-dot">{t.companyUnread}</span> : t.status === 'closed' ? <span className="o-chip ok">Solved</span> : null}
                  </span>
                </button>
              ))}
            </div>
          )}

          {view === 'new' && (
            <div className="o-hd-newbox">
              <BillingNote />
              <Composer
                withSubject
                autoFocus
                placeholder="Describe what you need. Add screenshots or files if they help."
                send={(input) => helpSendAction(input)}
                confirm={(_t, ids) => helpConfirmAction(ids)}
                onSent={(id) => void openThread(id).then(poll)}
              />
            </div>
          )}

          {thread && (
            <>
              <MessageList messages={thread.messages} me="company" companyId={thread.thread.companyId} />
              <div className="o-hd-foot">
                {thread.thread.status === 'closed' ? (
                  <span className="faint">Marked solved. Write again to reopen it.</span>
                ) : (
                  <button type="button" className="o-hd-link" onClick={() => void helpStatusAction(thread.thread.id, 'closed').then(() => openThread(thread.thread.id))}>
                    Mark as solved
                  </button>
                )}
              </div>
              <Composer threadId={thread.thread.id} send={(input) => helpSendAction(input)} confirm={(_t, ids) => helpConfirmAction(ids)} onSent={(id) => void openThread(id)} />
            </>
          )}
          {view !== 'list' && view !== 'new' && !thread && <p className="faint o-hd-empty">Loading…</p>}
        </section>
      )}
    </>
  );
}
