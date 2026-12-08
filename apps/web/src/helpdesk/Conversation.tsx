'use client';
import { useEffect, useRef, useState } from 'react';
import { Avatar, Icon } from '@orbit/ui';
import type { HelpMessage, SendInput, Side } from './data';

// The help desk conversation and its message box, shared by the company admin's help chat and
// Super Admin > Helpdesk. Files go straight from the browser to storage (5-minute upload links).

export const HELP_ACCEPT = '.png,.jpg,.jpeg,.webp,.pdf,.csv,.xlsx,.docx';
const TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);
const MAX_MB = 10;
const MAX_FILES = 5;

type Res<T> = { ok: true; data: T } | { ok: false; error: string };
type Sent = { threadId: string; uploads: { fileId: string; url: string; name: string }[] };

export const fmtSize = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const fmtTime = (d: Date | string) => new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
const fmtDay = (d: Date | string) => {
  const x = new Date(d);
  const today = new Date();
  const y = new Date(Date.now() - 86400000);
  if (x.toDateString() === today.toDateString()) return 'Today';
  if (x.toDateString() === y.toDateString()) return 'Yesterday';
  return x.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

/** The messages of one conversation, oldest first, with day separators and files. */
export function MessageList({ messages, me, companyId }: { messages: HelpMessage[]; me: Side; companyId: string }) {
  const end = useRef<HTMLDivElement>(null);
  // Newest message in view: scroll the message box only, never the page.
  useEffect(() => {
    const box = end.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [messages.length]);
  let day = '';
  return (
    <div ref={end} className="o-hd-msgs" role="log" aria-live="polite">
      {messages.map((m) => {
        const d = fmtDay(m.createdAt);
        const sep = d !== day;
        day = d;
        const mine = m.fromSide === me;
        return (
          <div key={m.id} className="o-hd-wrap">
            {sep && <div className="o-hd-day">{d}</div>}
            <div className={`o-hd-msg ${mine ? 'mine' : 'theirs'} ${m.fromSide}`}>
              {!mine && <Avatar name={m.authorName} size="sm" />}
              <div className="o-hd-bubble">
                <div className="o-hd-meta">
                  <strong>{mine ? 'You' : m.authorName}</strong> <span>{fmtTime(m.createdAt)}</span>
                </div>
                {m.body && <div className="o-hd-body">{m.body}</div>}
                {m.files.length > 0 && (
                  <div className="o-hd-files">
                    {m.files.map((f) => (
                      <a key={f.id} className="o-hd-file" href={`/api/help-files/${f.id}?c=${companyId}`} target="_blank" rel="noreferrer">
                        <Icon name={f.type.startsWith('image/') ? 'file' : 'clip'} size={14} />
                        <span className="o-hd-fname">{f.name}</span>
                        <span className="faint">{fmtSize(f.size)}</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * The message box: text, up to 5 files of 10 MB, Enter to send (Shift+Enter for a new line).
 * `withSubject` adds a subject line (a new conversation).
 */
export function Composer({
  threadId,
  send,
  confirm,
  onSent,
  placeholder = 'Write a message…',
  withSubject = false,
  autoFocus = false,
}: {
  threadId?: string;
  send: (input: SendInput) => Promise<Res<Sent>>;
  confirm: (threadId: string, fileIds: string[]) => Promise<Res<unknown>>;
  onSent: (threadId: string) => void;
  placeholder?: string;
  withSubject?: boolean;
  autoFocus?: boolean;
}) {
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  function add(list: File[]) {
    const bad = list.find((f) => !TYPES.has(f.type) || f.size > MAX_MB * 1024 * 1024);
    if (bad) setError(`${bad.name}: send a photo, PDF, Excel, Word or CSV file up to ${MAX_MB} MB.`);
    else setError(null);
    setFiles((now) => [...now, ...list.filter((f) => f !== bad && TYPES.has(f.type) && f.size <= MAX_MB * 1024 * 1024)].slice(0, MAX_FILES));
  }

  async function submit() {
    if (busy || (!body.trim() && !files.length)) return;
    setError(null);
    setBusy('Sending…');
    const res = await send({ threadId, subject: subject.trim() || undefined, body: body.trim(), files: files.map((f) => ({ name: f.name, type: f.type, size: f.size })) });
    if (!res.ok) {
      setBusy(null);
      setError(res.error);
      return;
    }
    const done: string[] = [];
    const failed: string[] = [];
    for (const [i, u] of res.data.uploads.entries()) {
      setBusy(`Uploading ${u.name}…`);
      const f = files[i];
      const r = await fetch(u.url, { method: 'PUT', headers: { 'Content-Type': f.type }, body: f }).catch(() => null);
      if (r?.ok) done.push(u.fileId);
      else failed.push(u.name);
    }
    if (done.length) await confirm(res.data.threadId, done);
    setBusy(null);
    setBody('');
    setSubject('');
    setFiles([]);
    if (failed.length) setError(`Message sent, but these files did not upload: ${failed.join(', ')}. Attach them again.`);
    onSent(res.data.threadId);
  }

  return (
    <div
      className="o-hd-compose"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        add(Array.from(e.dataTransfer.files));
      }}
    >
      {withSubject && (
        <input className="o-input" value={subject} maxLength={150} placeholder="Subject (optional), e.g. Work order approval not showing" aria-label="Subject" onChange={(e) => setSubject(e.target.value)} />
      )}
      <textarea
        className="o-input o-hd-text"
        rows={withSubject ? 4 : 2}
        value={body}
        maxLength={5000}
        placeholder={placeholder}
        aria-label="Message"
        autoFocus={autoFocus}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            void submit();
          }
        }}
        onPaste={(e) => {
          const pasted = Array.from(e.clipboardData.files);
          if (pasted.length) add(pasted);
        }}
      />
      {files.length > 0 && (
        <div className="o-hd-files">
          {files.map((f, i) => (
            <span key={`${f.name}${i}`} className="o-hd-file pending">
              <Icon name="clip" size={14} />
              <span className="o-hd-fname">{f.name}</span>
              <span className="faint">{fmtSize(f.size)}</span>
              <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      {error && (
        <div className="o-hd-error" role="alert">
          {error}
        </div>
      )}
      <div className="o-hd-bar">
        <button type="button" className="o-hd-attach" disabled={!!busy || files.length >= MAX_FILES} onClick={() => picker.current?.click()} title="Attach files (photo, PDF, Excel, Word, CSV; up to 10 MB)">
          <Icon name="clip" size={16} /> Attach
        </button>
        <input
          ref={picker}
          type="file"
          multiple
          accept={HELP_ACCEPT}
          hidden
          onChange={(e) => {
            add(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
        <span className="faint o-hd-hint">{busy ?? 'Enter to send · Shift+Enter new line'}</span>
        <button type="button" className="o-btn primary small o-hd-send" disabled={!!busy || (!body.trim() && !files.length)} onClick={() => void submit()}>
          <Icon name="send" size={14} /> Send
        </button>
      </div>
    </div>
  );
}
