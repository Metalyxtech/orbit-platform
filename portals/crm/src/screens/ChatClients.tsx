'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Button, EmptyState, Field } from '@orbit/ui';
import { markReadAction, openChatAction, sendMessageAction } from '../actions';
import type { Inbox } from '../server/whatsapp';
import { dateTime } from './format';
import { openLater } from './LeadClients';
import { useRun } from './useRun';

const TICK: Record<string, string> = { queued: 'Sending', sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Not sent' };

export function ChatView({ d, tz }: { d: Inbox; tz: string }) {
  const { busy, run, refresh } = useRun();
  const [text, setText] = useState('');
  const [tpl, setTpl] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const lead = d.lead;
  const unread = d.messages.some((m) => m.direction === 'in' && !m.readAt);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [d.messages.length, lead?.id]);
  useEffect(() => { if (lead && unread) void markReadAction({ leadId: lead.id }); }, [lead, unread]);
  // New messages show without reloading the page.
  useEffect(() => { if (!d.connected) return; const t = setInterval(() => { if (!document.hidden) refresh(); }, 15000); return () => clearInterval(t); }, [d.connected, refresh]);
  if (!d.chats.length && !lead) return <div className="o-panel"><EmptyState title="No messages yet"><p>{d.connected ? 'Messages buyers send to your WhatsApp number appear here.' : 'You can already write to any buyer: open a lead and choose Open in WhatsApp.'}</p></EmptyState></div>;
  const left = d.connected && d.credits?.hosted ? d.credits : null;
  return (
    <div className="crm-chat o-panel flush">
      <nav aria-label="Conversations">{d.chats.map((c) => <Link key={c.id} href={`/estatedesk/whatsapp?lead=${c.id}`} aria-current={c.id === lead?.id ? 'page' : undefined}><strong>{c.name}{c.unread > 0 && <i>{c.unread}</i>}</strong><span>{c.last}</span></Link>)}</nav>
      {lead && (
        <section>
          <header><div><strong>{lead.name}</strong><small>{lead.phone}</small></div><Link className="o-btn small" href={`/estatedesk/leads/view?id=${lead.id}`}>Open lead</Link></header>
          <div className="crm-msgs">{d.messages.map((m) => <div key={m.id} className={m.direction}><p>{m.body}</p><small>{dateTime(m.at, tz)}{m.direction === 'out' ? ` · ${TICK[m.status] ?? m.status}${m.error ? `: ${m.error}` : ''}` : ''}</small></div>)}{!d.messages.length && <p className="faint">No messages through the CRM number yet.</p>}<div ref={end} /></div>
          <footer>
            <Field label="Template"><select className="o-select" value={tpl} onChange={(e) => setTpl(e.target.value)}><option value="">{d.freeText ? 'None, write my own' : 'Choose a template'}</option>{d.templates.map((t) => <option key={t.id} value={t.id}>{t.name}{t.metaName ? ' (approved)' : ''}</option>)}</select></Field>
            {d.connected && d.freeText && !tpl && <textarea className="o-input" rows={2} aria-label="Message" placeholder="Write a message" maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} />}
            <div className="o-row crm-wrap">
              {d.connected && <Button variant="primary" disabled={busy || !(tpl || (d.freeText && text.trim()))} onClick={async () => { if (await run(() => sendMessageAction({ leadId: lead.id, text, templateId: tpl || null }), 'Sent')) (setText(''), setTpl('')); }}>Send</Button>}
              <Button className="crm-wa" disabled={busy} onClick={async () => { const go = openLater(); go((await run(() => openChatAction({ leadId: lead.id, templateId: tpl || null })))?.url); }}>Open in WhatsApp</Button>
            </div>
            {left && <p className={left.left < left.limit / 10 ? 'crm-warn' : 'faint'}>{left.left.toLocaleString('en-IN')} of {left.limit.toLocaleString('en-IN')} free messages left this month. Open in WhatsApp does not use them.</p>}
            {d.connected && !d.freeText && <p className="faint">This buyer has not written in the last 24 hours, so WhatsApp only accepts an approved template here.</p>}
          </footer>
        </section>
      )}
    </div>
  );
}
