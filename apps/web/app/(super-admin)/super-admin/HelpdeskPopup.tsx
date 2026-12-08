'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { deskPollAction } from '@/helpdesk/actions';

type Latest = { id: string; subject: string; preview: string; at: Date | string; company: string };

/**
 * Pops up on every Super Admin page when a company admin sends a new help message (checks every
 * 30 seconds). Refreshes the page so the Helpdesk badge and lists stay current.
 */
export function HelpdeskPopup() {
  const router = useRouter();
  const pathname = usePathname();
  const seen = useRef<number | null>(null);
  const [show, setShow] = useState<Latest | null>(null);

  useEffect(() => {
    let live = true;
    const check = async () => {
      if (document.hidden) return;
      const r = await deskPollAction();
      if (!live || !r.ok) return;
      const latest = r.data.latest;
      const at = latest ? new Date(latest.at).getTime() : 0;
      // The first check only records what is already there; later ones pop up anything newer.
      if (seen.current !== null && latest && at > seen.current) {
        setShow(latest);
        router.refresh();
      }
      seen.current = Math.max(seen.current ?? 0, at);
    };
    void check();
    const t = setInterval(() => void check(), 30_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [router]);

  // Already looking at that conversation: no pop-up needed.
  if (!show || pathname === `/super-admin/helpdesk/${show.id}`) return null;
  return (
    <div className="o-hd-toast" role="status" aria-live="polite">
      <div className="o-hd-toast-head">
        <strong>New help message</strong>
        <button type="button" className="o-hd-back" aria-label="Dismiss" onClick={() => setShow(null)}>
          ×
        </button>
      </div>
      <div className="o-hd-co">{show.company}</div>
      <div className="o-hd-toast-subj">{show.subject}</div>
      <div className="o-hd-prev">{show.preview}</div>
      <Link className="o-btn small primary" href={`/super-admin/helpdesk/${show.id}`} onClick={() => setShow(null)}>
        Open conversation
      </Link>
    </div>
  );
}
