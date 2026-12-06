'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, Chip, Icon, useToast } from '@orbit/ui';
import { PlanLockDialog } from '@/billing/PlanLock';
import { cancelCompanyPortalAction, requestCompanyPortalAction } from '../actions';

type Portal = { id: string; name: string; detail: string | null; roles: string[]; pages: string[]; state: 'on' | 'requested' | 'none' | 'locked'; inPlan: boolean };

export function PortalsClient({ portals, planPortals }: { portals: Portal[]; planPortals: string[] | null }) {
  const router = useRouter();
  const toast = useToast();
  const [lock, setLock] = useState<string | null>(null);
  const CHIP = {
    on: ['ok', 'In use'],
    requested: ['warn', 'Waiting for SteelConnect360'],
    none: ['grey', 'Not added'],
    locked: ['warn', 'Needs subscription'],
  } as const;
  async function act(p: Portal, kind: 'request' | 'cancel') {
    const res = kind === 'request' ? await requestCompanyPortalAction({ portal: p.id }) : await cancelCompanyPortalAction({ portal: p.id });
    if (!res.ok) return toast(res.error, 'bad');
    toast(kind === 'request' ? `${p.name} requested. SteelConnect360 will review it.` : `${p.name} request withdrawn.`);
    router.refresh();
  }
  return (
    <>
      {planPortals && (
        <div className="o-banner info" style={{ margin: 0 }}>
          Your plan includes <strong>{planPortals.join(', ')}</strong>. Other portals show <strong>Needs subscription</strong>: their pages, settings and linked options open when your plan includes
          them.
        </div>
      )}
      <div className="o-form-gallery">
        {portals.map((p) => (
          <article key={p.id} className={`o-panel o-form-card${p.state === 'locked' || (!p.inPlan && p.state === 'none') ? ' o-locked' : ''}`}>
            <div className="o-row" style={{ justifyContent: 'space-between' }}>
              <h2 style={{ margin: 0 }}>{p.name}</h2>
              <Chip tone={CHIP[!p.inPlan && p.state === 'none' ? 'locked' : p.state][0]}>{CHIP[!p.inPlan && p.state === 'none' ? 'locked' : p.state][1]}</Chip>
            </div>
            {p.detail && <p style={{ fontSize: 13, margin: '8px 0 0' }}>{p.detail}</p>}
            <p className="muted" style={{ fontSize: 12, margin: '8px 0 4px' }}>
              Pages: {p.pages.join(', ')}
            </p>
            {p.roles.length > 0 && (
              <p className="faint" style={{ fontSize: 11, margin: 0 }}>
                Roles inside: {p.roles.join(', ')}
              </p>
            )}
            <div className="o-row" style={{ marginTop: 'auto', paddingTop: 12 }}>
              {(p.state === 'locked' || (p.state === 'none' && !p.inPlan)) && (
                <Button onClick={() => setLock(p.name)}>
                  <Icon name="lock" size={14} /> Add {p.name} to your plan
                </Button>
              )}
              {p.state === 'none' && p.inPlan && (
                <Button variant="primary" onClick={() => act(p, 'request')}>
                  Request {p.name}
                </Button>
              )}
              {p.state === 'requested' && <Button onClick={() => act(p, 'cancel')}>Withdraw request</Button>}
              {p.state === 'on' && (
                <Link className="o-btn" href="/manage/company/people">
                  Give it to people
                </Link>
              )}
            </div>
          </article>
        ))}
      </div>
      <PlanLockDialog portal={lock} planPortals={planPortals ?? []} admin onClose={() => setLock(null)} />
    </>
  );
}
