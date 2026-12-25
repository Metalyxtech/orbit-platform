'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Button, Icon } from '@orbit/ui';
import { isNoLogin } from '@orbit/core/no-login';
import type { FlowEditors } from '@/company-admin/approvals';
import type { PeopleData } from '@/company-admin/people';
import { PlanLockDialog } from '@/billing/PlanLock';
import { AddPersonWizard } from './AddPersonWizard';
import type { AccessChoices } from '@/company-admin/access';
import { PeopleList } from '@/company-admin/PeopleList';
import { saveManyAccessAction } from '../actions';
import { PortalView } from './PortalView';

// Company admin > People and portals, in three views (each its own address):
//   Staff with login   people who sign in
//   Crew without login workers a supervisor fills hours for
//   By portal          who uses one portal, and what they do there

export type PeopleView = 'staff' | 'crew' | 'portals';
const BASE = '/manage/company/people';

export function PeopleClient({ data, choices, me, seats, view, flows }: { data: PeopleData; choices: AccessChoices; me: string; seats: { used: number; total: number } | null; view: PeopleView; flows: FlowEditors | null }) {
  const [adding, setAdding] = useState(false);
  // A portal switched on but outside the paid plan shows locked, with "needs a subscription".
  const [lock, setLock] = useState<string | null>(null);
  const staff = data.people.filter((p) => !isNoLogin(p.email));
  const crew = data.people.filter((p) => isNoLogin(p.email));
  const waiting = staff.filter((p) => p.status === 'pending').length;
  const asked = data.people.filter((p) => data.portals.some((x) => p.access[x.id] === 'requested')).length;

  const tabs: { id: PeopleView; label: string; n?: number; href: string }[] = [
    { id: 'staff', label: 'Staff with login', n: staff.length, href: BASE },
    { id: 'crew', label: 'Crew without login', n: crew.length, href: `${BASE}?view=crew` },
    { id: 'portals', label: 'By portal', href: `${BASE}?view=portals` },
  ];

  return (
    <div className="o-page">
      <div className="o-page-head">
        <div>
          <h1>People and portals</h1>
          <p>Who works here, which portals they open, and the projects and sites they work on. Open a person, or tick several to change them together.</p>
        </div>
        <div className="o-row">
          <Link className="o-btn" href="/manage/company/portals">
            Company portals
          </Link>
          <Button variant="primary" onClick={() => setAdding(true)}>
            Add person
          </Button>
        </div>
      </div>

      <div className="o-kpis o-pp-kpis">
        <Link href={BASE} className="o-kpi">
          <span className="o-kpi-ico" aria-hidden><Icon name="team" size={16} /></span>
          <div className="v">{staff.length}</div>
          <div className="l">Staff with login</div>
        </Link>
        <Link href={`${BASE}?view=crew`} className="o-kpi">
          <span className="o-kpi-ico" aria-hidden><Icon name="wrench" size={16} /></span>
          <div className="v">{crew.length}</div>
          <div className="l">Crew without login</div>
        </Link>
        <div className="o-kpi">
          <span className="o-kpi-ico" aria-hidden><Icon name="clock" size={16} /></span>
          <div className="v">{waiting}</div>
          <div className="l">Waiting to join</div>
        </div>
        <Link href={`${BASE}?view=portals`} className="o-kpi">
          <span className="o-kpi-ico" aria-hidden><Icon name="inbox" size={16} /></span>
          <div className="v">{asked}</div>
          <div className="l">Asked for a portal</div>
        </Link>
      </div>

      {seats && (
        <div className={`o-banner${seats.used >= seats.total ? ' hivis' : ''}`} role="status">
          <strong>
            {seats.used} of {seats.total} seats in use
          </strong>
          {seats.used >= seats.total
            ? '. Every seat is taken: buy more seats to add someone (management viewers, up to 2, do not need one).'
            : `. ${seats.total - seats.used} free to give to new people at no extra cost.`}{' '}
          <Link href="/manage/company/billing">{seats.used >= seats.total ? 'Buy more seats' : 'Seats and billing'}</Link>
        </div>
      )}
      {adding && <AddPersonWizard portals={data.portals} locked={data.locked} onLocked={setLock} roleNames={data.roleNames} people={data.people} onDone={() => setAdding(false)} />}

      <nav className="o-pp-tabs" aria-label="People views">
        {tabs.map((t) => (
          <Link key={t.id} href={t.href} className={t.id === view ? 'on' : undefined} aria-current={t.id === view ? 'page' : undefined}>
            {t.label}
            {t.n !== undefined && <span className="o-pp-n">{t.n}</span>}
          </Link>
        ))}
      </nav>

      {view === 'staff' && <PeopleList key="staff" data={data} choices={choices} people={staff} me={me} crew={false} base={BASE} saveMany={saveManyAccessAction} />}
      {view === 'crew' && (
        <>
          <p className="muted o-pp-note">Crew do not sign in. Their supervisor fills in their hours on the crew timesheet. They use no seat.</p>
          <PeopleList key="crew" data={data} choices={choices} people={crew} me={me} crew base={BASE} saveMany={saveManyAccessAction} />
        </>
      )}
      {view === 'portals' && <PortalView data={data} flows={flows} onLocked={setLock} />}

      <PlanLockDialog portal={lock} planPortals={data.portals.map((p) => p.name)} admin onClose={() => setLock(null)} />
    </div>
  );
}
