import Link from 'next/link';
import { Chip, EmptyState, type ChipTone } from '@orbit/ui';
import { byDay, type TimelineLine } from './timeline';
import type { ActivityKind } from './types';

// A history, newest first, grouped by day: time, area, what happened (with the record and the
// file), and who did it. Used by the search pages and Super Admin activity.

const KIND: Record<ActivityKind, { label: string; tone: ChipTone }> = {
  step: { label: 'Step', tone: 'grey' },
  submit: { label: 'Submitted', tone: 'steel' },
  approval: { label: 'Approved', tone: 'ok' },
  rejection: { label: 'Rejected / returned', tone: 'bad' },
  file: { label: 'File', tone: 'hivis' },
};

export function TimelineView({
  lines,
  timeZone,
  olderHref,
  showWho = true,
  linkRecords = true,
}: {
  lines: TimelineLine[];
  timeZone: string;
  olderHref: string | null;
  showWho?: boolean;
  linkRecords?: boolean;
}) {
  if (!lines.length) return <EmptyState title="Nothing recorded here yet." />;
  return (
    <div>
      {byDay(lines, timeZone).map((d) => (
        <section key={d.day} aria-label={d.day}>
          <div className="o-tl-day">{d.day}</div>
          {d.lines.map((l) => (
            <div key={l.id} className="o-tl-line">
              <time dateTime={l.at.toISOString()}>{l.at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone })}</time>
              <div>
                <Chip tone={KIND[l.kind].tone}>{l.kind === 'step' ? l.area : KIND[l.kind].label}</Chip>
              </div>
              <div className="o-tl-what">
                <div>
                  {l.text}
                  {l.file && (
                    <>
                      {' '}
                      <strong>· {l.file}</strong>
                    </>
                  )}
                </div>
                <div className="o-tl-meta">
                  {[showWho ? l.by : null, l.kind !== 'step' ? l.area : null].filter(Boolean).join(' · ')}
                  {l.ref && (
                    <>
                      {' · '}
                      {linkRecords && l.href ? <Link href={l.href}>{l.ref}</Link> : l.ref}
                    </>
                  )}
                </div>
              </div>
            </div>
          ))}
        </section>
      ))}
      {olderHref && (
        <div style={{ paddingTop: 12 }}>
          <Link className="o-btn" href={olderHref}>
            Show older
          </Link>
        </div>
      )}
    </div>
  );
}

/** Area and kind filter links for a timeline page. */
export function TimelineFilters({ base, area, only, areas, extra = {} }: { base: string; area?: string; only?: string; areas: string[]; extra?: Record<string, string> }) {
  const href = (p: { area?: string; only?: string }) => {
    const qs = new URLSearchParams(extra);
    if (p.area) qs.set('area', p.area);
    if (p.only) qs.set('only', p.only);
    const s = qs.toString();
    return s ? `${base}?${s}` : base;
  };
  return (
    <div className="o-row" style={{ gap: 6, flexWrap: 'wrap' }} role="group" aria-label="Show">
      <Link className={`o-btn small${!area && !only ? ' primary' : ''}`} href={href({})}>
        Everything
      </Link>
      <Link className={`o-btn small${only === 'decisions' ? ' primary' : ''}`} href={href({ area, only: 'decisions' })}>
        Approvals and rejections
      </Link>
      <Link className={`o-btn small${only === 'files' ? ' primary' : ''}`} href={href({ area, only: 'files' })}>
        Files
      </Link>
      <span className="faint" style={{ alignSelf: 'center', margin: '0 4px' }}>
        |
      </span>
      {areas.map((a) => (
        <Link key={a} className={`o-btn small${area === a ? ' primary' : ''}`} href={href({ area: a, only })}>
          {a}
        </Link>
      ))}
    </div>
  );
}
