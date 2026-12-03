'use client';
import { useActionState, useState, type CSSProperties } from 'react';
import { Icon, type IconName } from '@orbit/ui';
import { PORTAL_CATALOG } from '@/portal-catalog';
import { PortalPreview } from './PortalPreview';
import { requestPortalInfoAction, type InfoState } from './sign-in/info-action';

// Sign-in brand panel: every portal as a glass tile with two icons and its name. A tile opens the
// portal's workflow and dashboard preview; under the tiles, visitors can ask for the portal guide.

/** The second icon on each tile (the first is the portal's own). */
const SECOND: Record<string, IconName> = {
  sales: 'trend',
  procurement: 'truck',
  production: 'sliders',
  quality: 'shield',
  timesheet: 'calendar',
  hr: 'user',
  custom: 'sliders',
};
const FIRST: Record<string, IconName> = { sales: 'cart', procurement: 'receipt', production: 'wrench', quality: 'check', timesheet: 'clock', hr: 'team', custom: 'puzzle' };

const initial: InfoState = { status: 'idle' };

export function WorkspaceTiles() {
  const [preview, setPreview] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [state, action, pending] = useActionState(requestPortalInfoAction, initial);

  return (
    <div className="o-ws-show">
      <div className="o-ws-kicker">Your industrial workspace</div>
      <div className="o-ws-grid" role="list">
        {PORTAL_CATALOG.map((p) => (
          <button
            key={p.id}
            type="button"
            role="listitem"
            className="o-ws-card"
            style={{ '--accent': p.accent } as CSSProperties}
            onClick={() => setPreview(p.id)}
            aria-haspopup="dialog"
            title={`${p.name}: ${p.tagline}. Click for its workflow and dashboard.`}
          >
            <span className="o-ws-icons" aria-hidden>
              <span>
                <Icon name={FIRST[p.id] ?? p.icon} size={22} />
              </span>
              <span>
                <Icon name={SECOND[p.id] ?? 'grid'} size={22} />
              </span>
            </span>
            <span className="o-ws-name">
              {p.name.replace(/ portal$/i, '')} Portal
              {p.badge && <em>{p.badge}</em>}
            </span>
          </button>
        ))}
      </div>

      <div className="o-ws-more">
        {state.status === 'sent' ? (
          <p role="status">
            <Icon name="mail" size={14} /> The portal guide is on its way{state.email ? ` to ${state.email}` : ''}.
          </p>
        ) : !formOpen ? (
          <button type="button" className="o-ws-link" onClick={() => setFormOpen(true)}>
            <Icon name="mail" size={14} /> Get the portal guide by email
          </button>
        ) : (
          <form action={action} className="o-ws-form">
            {PORTAL_CATALOG.map((p) => (
              <input key={p.id} type="hidden" name="portals" value={p.id} />
            ))}
            <input type="text" name="hp_trap_9x" tabIndex={-1} autoComplete="new-password" className="o-hp" aria-hidden defaultValue="" />
            <input name="email" type="email" required placeholder="Work email *" autoComplete="email" aria-label="Work email" />
            <input name="phone" type="tel" required minLength={6} placeholder="Phone *" autoComplete="tel" aria-label="Phone" />
            <input name="company" placeholder="Company" autoComplete="organization" aria-label="Company" />
            <button type="submit" disabled={pending}>
              {pending ? 'Sending…' : 'Send'}
            </button>
            {state.status === 'error' && (
              <span className="o-ws-err" role="alert">
                {state.message}
              </span>
            )}
          </form>
        )}
        <a className="o-ws-link" href="/pricing">
          Plans and pricing <Icon name="right" size={12} />
        </a>
      </div>

      {preview && (
        <PortalPreview id={preview} picked onClose={() => setPreview(null)} onSwitch={(id) => setPreview(id)} onToggle={() => undefined} onRequest={() => (setPreview(null), setFormOpen(true))} />
      )}
    </div>
  );
}
