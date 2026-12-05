'use client';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Button, Chip, useToast } from '@orbit/ui';
import { saveRoleNamesAction } from './actions';

type Role = { id: string; standard: string; detail: string; suggestions?: string[] };
type Names = { company: Record<string, string>; portals: Record<string, Record<string, string>> };

/** One row per role: the standard name and what it does, the company's own name, and quick picks. */
function RoleRow({ role, scope, value, max, onChange }: { role: Role; scope: string; value: string; max: number; onChange: (v: string) => void }) {
  const renamed = !!value.trim() && value.trim() !== role.standard;
  return (
    <div className={`o-rolename${renamed ? ' on' : ''}`}>
      <div className="o-rolename-std">
        <div className="o-row" style={{ gap: 8 }}>
          <strong>{role.standard}</strong>
          {renamed && <Chip tone="ok">Renamed</Chip>}
        </div>
        <span className="faint">{role.detail}</span>
      </div>
      <div className="o-rolename-edit">
        <label className="o-field">
          <span>Your name for this role</span>
          <input className="o-input" value={value} maxLength={max} placeholder={role.standard} onChange={(e) => onChange(e.target.value)} aria-label={`Your name for ${role.standard} (${scope})`} />
        </label>
        <div className="o-rolename-picks">
          {(role.suggestions ?? []).map((s) => (
            <button key={s} type="button" className={`o-pick${value.trim() === s ? ' on' : ''}`} onClick={() => onChange(s)}>
              {s}
            </button>
          ))}
          {renamed && (
            <button type="button" className="o-pick reset" onClick={() => onChange('')}>
              Use standard name
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function RoleNamesClient({ companyRoles, portals, names, max }: { companyRoles: Role[]; portals: { id: string; name: string; roles: Role[] }[]; names: Names; max: number }) {
  const router = useRouter();
  const toast = useToast();
  const [company, setCompany] = useState<Record<string, string>>(names.company);
  const [byPortal, setByPortal] = useState<Record<string, Record<string, string>>>(names.portals);
  const [busy, setBusy] = useState(false);

  const changes = useMemo(() => {
    const norm = (v: string | undefined, std: string) => (v ?? '').trim() || std;
    let n = 0;
    for (const r of companyRoles) if (norm(company[r.id], r.standard) !== norm(names.company[r.id], r.standard)) n++;
    for (const p of portals) for (const r of p.roles) if (norm(byPortal[p.id]?.[r.id], r.standard) !== norm(names.portals[p.id]?.[r.id], r.standard)) n++;
    return n;
  }, [company, byPortal, names, companyRoles, portals]);
  const renamedIn = (p: { id: string; roles: Role[] }) => p.roles.filter((r) => (byPortal[p.id]?.[r.id] ?? '').trim() && byPortal[p.id][r.id].trim() !== r.standard).length;

  async function save() {
    setBusy(true);
    try {
      const res = await saveRoleNamesAction({ company, portals: byPortal });
      if (res.ok) {
        toast(res.data.changed ? `Role names saved. Everyone sees the new names now.` : 'Nothing to change.');
        router.refresh();
      } else toast(res.error, 'bad');
    } finally {
      setBusy(false);
    }
  }
  function reset() {
    setCompany(names.company);
    setByPortal(names.portals);
  }

  return (
    <>
      <section className="o-panel" style={{ marginBottom: 18 }}>
        <div className="o-panel-head">
          <div>
            <h2>Company roles</h2>
            <span className="faint">The role each person has across the company. Shown in the menu, People and portals and messages.</span>
          </div>
        </div>
        <div className="o-rolename-list">
          {companyRoles.map((r) => (
            <RoleRow key={r.id} role={r} scope="company" max={max} value={company[r.id] ?? ''} onChange={(v) => setCompany((c) => ({ ...c, [r.id]: v }))} />
          ))}
        </div>
      </section>

      {portals.map((p) => {
        const n = renamedIn(p);
        return (
          <details key={p.id} className="o-panel o-rolename-portal" style={{ marginBottom: 14 }}>
            <summary>
              <div>
                <h2>{p.name} roles</h2>
                <span className="faint">{p.roles.map((r) => (byPortal[p.id]?.[r.id] ?? '').trim() || r.standard).join(' · ')}</span>
              </div>
              {n > 0 && <Chip tone="ok">{n} renamed</Chip>}
            </summary>
            <div className="o-rolename-list" style={{ marginTop: 14 }}>
              {p.roles.map((r) => (
                <RoleRow
                  key={r.id}
                  role={r}
                  scope={p.name}
                  max={max}
                  value={byPortal[p.id]?.[r.id] ?? ''}
                  onChange={(v) => setByPortal((b) => ({ ...b, [p.id]: { ...(b[p.id] ?? {}), [r.id]: v } }))}
                />
              ))}
            </div>
          </details>
        );
      })}

      <div className={`o-savebar${changes ? '' : ' idle'}`} role="region" aria-label="Save role names">
        <span>{changes ? `${changes} change${changes === 1 ? '' : 's'} not saved yet` : 'All role names are saved'}</span>
        <div className="o-row" style={{ gap: 8 }}>
          {changes > 0 && (
            <Button onClick={reset} disabled={busy}>
              Undo
            </Button>
          )}
          <Button variant="primary" onClick={save} disabled={busy || !changes}>
            {busy ? 'Saving...' : 'Save role names'}
          </Button>
        </div>
      </div>
    </>
  );
}
