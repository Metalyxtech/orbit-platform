'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, Icon, type IconName, useToast } from '@orbit/ui';
import type { PeopleData } from '@/company-admin/people';
import { addPersonAction } from '../actions';

// Add person, one easy question at a time: who → what they do → where they work → who is their
// boss → check and add. Plain words throughout, so anyone can set up a new person.

type Role = 'employee' | 'supervisor' | 'project_manager' | 'management' | 'company_admin';

const ROLES: { id: Role; icon: IconName; says: string }[] = [
  { id: 'employee', icon: 'user', says: 'Does the work. Fills in their own hours and asks for leave.' },
  { id: 'supervisor', icon: 'team', says: 'Leads a team. Checks the team’s hours and leave.' },
  { id: 'project_manager', icon: 'folder', says: 'Runs projects. Checks hours spent on their projects.' },
  { id: 'management', icon: 'chart', says: 'Owner, CEO, GM or director. Sees everything, can stop any process with a comment. The first 2 are free (no seat).' },
  { id: 'company_admin', icon: 'shield', says: 'Sets up the company: people, portals, billing and settings.' },
];

const every = (r: Role) => r === 'company_admin' || r === 'management';
const STEPS = ['Who', 'Job', 'Portals', 'Boss', 'Check'] as const;

export function AddPersonWizard({
  portals,
  locked,
  onLocked,
  roleNames,
  people,
  onDone,
}: {
  portals: PeopleData['portals'];
  locked: PeopleData['locked'];
  onLocked: (name: string) => void;
  roleNames: Record<string, string>;
  people: PeopleData['people'];
  onDone: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [v, setV] = useState({ name: '', email: '', title: '' });
  const [role, setRole] = useState<Role>('employee');
  const [picked, setPicked] = useState<string[]>(portals.length === 1 ? [portals[0].id] : []);
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [boss, setBoss] = useState('');
  const [busy, setBusy] = useState(false);

  // Admins and management get every portal and have no boss: those two steps are skipped.
  const skip = (i: number) => every(role) && (STEPS[i] === 'Portals' || STEPS[i] === 'Boss');
  const go = (dir: 1 | -1) => {
    let i = step + dir;
    while (skip(i)) i += dir;
    setStep(i);
  };
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email.trim());
  const ready = [v.name.trim().length >= 2 && emailOk, true, every(role) || picked.length > 0, true, true][step];
  const first = v.name.trim().split(' ')[0] || 'They';
  const bosses = people.filter((p) => p.status === 'active').sort((a, b) => Number(b.role !== 'employee') - Number(a.role !== 'employee') || a.name.localeCompare(b.name));
  const bossName = bosses.find((p) => p.membershipId === boss)?.name;
  const roleOf = (p: PeopleData['portals'][number]) => roles[p.id] ?? p.roles?.find((r) => r.id !== 'admin')?.id;

  async function save() {
    setBusy(true);
    const res = await addPersonAction({
      ...v,
      role,
      title: v.title || undefined,
      portals: every(role) ? portals.map((p) => p.id) : picked,
      portalRoles: every(role)
        ? {}
        : Object.fromEntries(
            picked.flatMap((id) => {
              const p = portals.find((x) => x.id === id);
              const r = p && roleOf(p);
              return r ? [[id, r]] : [];
            }),
          ),
      supervisorId: !every(role) && boss ? boss : undefined,
    });
    setBusy(false);
    if (!res.ok) return toast(res.error, 'bad');
    toast(`${v.name} added. They can sign in now with ${v.email}.`);
    onDone();
    router.refresh();
  }

  return (
    <div className="o-panel o-wiz">
      <div className="o-row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0 }}>Add a person</h2>
        <Button size="small" onClick={onDone}>
          Cancel
        </Button>
      </div>
      <ol className="o-wiz-steps" aria-label="Steps">
        {STEPS.map((s, i) =>
          skip(i) ? null : (
            <li key={s} className={i === step ? 'on' : i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined}>
              <span>{i < step ? <Icon name="check" size={11} /> : i + 1}</span>
              {s}
            </li>
          ),
        )}
      </ol>

      {STEPS[step] === 'Who' && (
        <div className="o-wiz-body">
          <h3>Who is joining?</h3>
          <label className="o-field">
            Full name *
            <input className="o-input" autoFocus value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="e.g. Joseph Thomas" />
          </label>
          <label className="o-field">
            Email * <span className="faint">(they sign in with this)</span>
            <input className="o-input" type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} placeholder="name@company.com" />
          </label>
          <label className="o-field">
            Job title <span className="faint">(optional)</span>
            <input className="o-input" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="e.g. Welder, Storekeeper" />
          </label>
        </div>
      )}

      {STEPS[step] === 'Job' && (
        <div className="o-wiz-body">
          <h3>What does {first} do?</h3>
          <div className="o-wiz-cards" role="radiogroup" aria-label="What they do">
            {ROLES.map((r) => (
              <label key={r.id} className={`o-wiz-card ${role === r.id ? 'on' : ''}`}>
                <input type="radio" name="wiz-role" checked={role === r.id} onChange={() => setRole(r.id)} />
                <span className="o-wiz-ico" aria-hidden>
                  <Icon name={r.icon} size={18} />
                </span>
                <span>
                  <strong>{roleNames[r.id] ?? r.id}</strong>
                  <span className="o-wiz-says">{r.says}</span>
                </span>
              </label>
            ))}
          </div>
        </div>
      )}

      {STEPS[step] === 'Portals' && (
        <div className="o-wiz-body">
          <h3>Where does {first} work?</h3>
          <p className="muted o-wiz-help">Tick each portal they use. Then pick what they do there.</p>
          {portals.map((p) => {
            const on = picked.includes(p.id);
            const choices = p.roles?.filter((r) => r.id !== 'admin') ?? [];
            return (
              <div key={p.id} className={`o-wiz-portal ${on ? 'on' : ''}`}>
                <label className="o-row" style={{ gap: 8, fontWeight: 600 }}>
                  <input type="checkbox" checked={on} onChange={(e) => setPicked((x) => (e.target.checked ? [...x, p.id] : x.filter((y) => y !== p.id)))} />
                  {p.name}
                </label>
                {on && choices.length > 0 && (
                  <div className="o-wiz-roles" role="radiogroup" aria-label={`${p.name}: what they do`}>
                    {choices.map((r) => (
                      <label key={r.id} className={`o-wiz-role ${roleOf(p) === r.id ? 'on' : ''}`}>
                        <input type="radio" name={`wiz-${p.id}`} checked={roleOf(p) === r.id} onChange={() => setRoles((x) => ({ ...x, [p.id]: r.id }))} />
                        <span>
                          <strong>{r.label}</strong>
                          {'detail' in r && r.detail && <span className="o-wiz-says">{String(r.detail)}</span>}
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          {locked.map((p) => (
            <button key={p.id} type="button" className="o-wiz-portal o-locked" onClick={() => onLocked(p.name)}>
              <Icon name="lock" size={12} /> {p.name} · needs a subscription
            </button>
          ))}
        </div>
      )}

      {STEPS[step] === 'Boss' && (
        <div className="o-wiz-body">
          <h3>Who is {first}’s boss?</h3>
          <p className="muted o-wiz-help">The boss checks {first}’s hours (and leave, if you chose that in Approval workflows).</p>
          <select className="o-select" value={boss} onChange={(e) => setBoss(e.target.value)} aria-label="Boss">
            <option value="">No boss: a company admin checks</option>
            {bosses.map((p) => (
              <option key={p.membershipId} value={p.membershipId}>
                {p.name}
                {p.title ? ` · ${p.title}` : ` · ${roleNames[p.role] ?? p.role}`}
              </option>
            ))}
          </select>
        </div>
      )}

      {STEPS[step] === 'Check' && (
        <div className="o-wiz-body">
          <h3>Check and add</h3>
          <dl className="o-wiz-sum">
            <dt>Name</dt>
            <dd>
              {v.name} · {v.email}
              {v.title && ` · ${v.title}`}
            </dd>
            <dt>Does</dt>
            <dd>{roleNames[role] ?? role}</dd>
            <dt>Works in</dt>
            <dd>
              {every(role)
                ? 'Every portal'
                : picked
                    .map((id) => {
                      const p = portals.find((x) => x.id === id)!;
                      const r = p.roles?.find((x) => x.id === roleOf(p));
                      return r ? `${p.name} (${r.label})` : p.name;
                    })
                    .join(', ')}
            </dd>
            {!every(role) && (
              <>
                <dt>Boss</dt>
                <dd>{bossName ?? 'None: a company admin checks'}</dd>
              </>
            )}
          </dl>
          {!every(role) && (
            <div className="o-wiz-flow" aria-label="How their hours get approved">
              <span className="o-wiz-flow-box">{first} sends hours</span>
              <Icon name="right" size={14} />
              <span className="o-wiz-flow-box on">{bossName ?? 'Company admin'} checks</span>
              <Icon name="right" size={14} />
              <span className="o-wiz-flow-box done">
                <Icon name="check" size={12} /> Done
              </span>
            </div>
          )}
        </div>
      )}

      <div className="o-row o-wiz-nav">
        {step > 0 && (
          <Button onClick={() => go(-1)} disabled={busy}>
            Back
          </Button>
        )}
        <span style={{ flex: 1 }} />
        {STEPS[step] === 'Check' ? (
          <Button variant="primary" disabled={busy} onClick={save}>
            {busy ? 'Adding…' : `Add ${first}`}
          </Button>
        ) : (
          <Button variant="primary" disabled={!ready} onClick={() => go(1)}>
            Next
          </Button>
        )}
      </div>
    </div>
  );
}
