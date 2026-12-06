'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, Icon, useToast } from '@orbit/ui';
import type { ApprovalFlow } from '@orbit/core/portals';
import type { StepWho } from '@/company-admin/approval-people';
import { changePersonPortalAction, setPersonPortalRoleAction } from '../actions';

// A flow as big boxes anyone can follow: who starts it → who checks it, in order → done.
// Each box names the real people who do that step today.

function Arrow() {
  return (
    <div className="o-fd-arrow" aria-hidden>
      <Icon name="right" size={18} />
    </div>
  );
}

/** Nobody does this step yet: choose a person, saved as their role in that portal. */
function ChoosePerson({ pick }: { pick: NonNullable<StepWho['pick']> }) {
  const toast = useToast();
  const router = useRouter();
  const [id, setId] = useState('');
  const [busy, setBusy] = useState(false);
  if (!pick.candidates.length)
    return (
      <Link className="o-btn small" href="/manage/company/people">
        Add a person first
      </Link>
    );
  async function save() {
    setBusy(true);
    // Someone without the portal yet gets it first, then the role.
    const chosen = pick.candidates.find((c) => c.id === id);
    const grant = chosen && !chosen.access ? await changePersonPortalAction({ membershipId: id, portal: pick.portal, action: 'grant' }) : { ok: true as const };
    const res = grant.ok ? await setPersonPortalRoleAction({ membershipId: id, portal: pick.portal, role: pick.role }) : grant;
    setBusy(false);
    if (!res.ok) return toast(res.error ?? 'Could not save', 'bad');
    toast(`Saved. They are now ${pick.roleName}.`);
    router.refresh();
  }
  return (
    <div className="o-fd-pick">
      <select aria-label={`Choose who is ${pick.roleName}`} value={id} onChange={(e) => setId(e.target.value)}>
        <option value="">Choose a person…</option>
        {pick.candidates.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
            {c.access ? '' : ' (also gets this portal)'}
          </option>
        ))}
      </select>
      <Button size="small" variant="primary" disabled={!id || busy} onClick={save}>
        {busy ? 'Saving…' : 'Save'}
      </Button>
    </div>
  );
}

function Step({ n, label, who }: { n: number; label: string; who?: StepWho }) {
  const nobody = who && !who.names.length && !who.hint;
  return (
    <div className={`o-fd-box step ${nobody ? 'empty' : ''}`}>
      <div className="o-fd-num" aria-hidden>
        {n}
      </div>
      <div className="o-fd-body">
        <div className="o-fd-kicker">Step {n} · checks it</div>
        <strong>{label}</strong>
        {who && who.names.length > 0 && !(who.names.length === 1 && who.names[0] === label) && (
          <div className="o-fd-people">
            <Icon name="team" size={13} />
            <span>
              {who.names.join(', ')}
              {who.more > 0 && ` +${who.more} more`}
            </span>
          </div>
        )}
        {who?.hint && <div className="o-fd-hint">{who.names.length ? who.hint : `${who.hint} — nobody set yet`}</div>}
        {who?.link && (
          <Link className="o-fd-link" href={who.link.href}>
            {who.link.label} ›
          </Link>
        )}
        {nobody && (
          <>
            <div className="o-fd-warn">
              <Icon name="dot" size={13} /> Nobody does this yet
            </div>
            {who.pick && <ChoosePerson pick={who.pick} />}
          </>
        )}
      </div>
    </div>
  );
}

export function FlowDiagram({ f, who }: { f: ApprovalFlow; who?: StepWho[] }) {
  return (
    <ol className="o-fd" aria-label={`${f.name}: ${f.steps.length ? f.steps.join(', then ') : 'no approval'}`}>
      <li className="o-fd-box start">
        <div className="o-fd-num" aria-hidden>
          <Icon name="user" size={14} />
        </div>
        <div className="o-fd-body">
          <div className="o-fd-kicker">Starts</div>
          <strong>{f.start ?? 'Someone sends it'}</strong>
        </div>
      </li>
      {f.steps.map((s, i) => (
        <li key={`${s}-${i}`} className="o-fd-pair">
          <Arrow />
          <Step n={i + 1} label={s} who={who?.[i]} />
        </li>
      ))}
      <li className="o-fd-pair">
        <Arrow />
        <div className="o-fd-box done">
          <div className="o-fd-num" aria-hidden>
            <Icon name="check" size={14} />
          </div>
          <div className="o-fd-body">
            <div className="o-fd-kicker">Done</div>
            <strong>{f.steps.length ? 'Approved' : 'No approval needed'}</strong>
          </div>
        </div>
      </li>
    </ol>
  );
}
