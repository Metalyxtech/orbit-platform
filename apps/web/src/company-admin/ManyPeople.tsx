'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, ConfirmDialog, Segmented, useToast } from '@orbit/ui';
import type { ActionResult } from '@orbit/core/next';
import type { AccessChoices, SaveMany } from './access';
import type { PeopleData } from './people';
import { CheckList, SitePicker } from './SitePicker';

// The bar under the list once people are ticked: the same portal, projects or sites for all of them.

export type SaveManyAction = (input: SaveMany) => Promise<ActionResult<{ changed: number; skipped: number; outside: number }>>;
type What = 'portal' | 'crm' | 'teams';

export function ManyPeople({ ids, data, choices, save, onClear }: { ids: string[]; data: PeopleData; choices: AccessChoices; save: SaveManyAction; onClear: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [what, setWhat] = useState<What | null>(null);
  const [busy, setBusy] = useState(false);
  const [on, setOn] = useState(true);
  const [portal, setPortal] = useState(data.portals[0]?.id ?? '');
  const [role, setRole] = useState('');
  const [projects, setProjects] = useState<string[] | null>(null);
  const [sites, setSites] = useState<string[] | null>(null);
  const [teams, setTeams] = useState<string[]>([]);
  if (!ids.length) return null;
  const n = ids.length === 1 ? '1 person' : `${ids.length} people`;
  const roles = data.portals.find((p) => p.id === portal)?.roles?.filter((r) => r.id !== 'admin');
  const open = (w: What) => { setOn(true); setRole(''); setProjects(null); setSites(null); setTeams([]); setWhat(w); };
  const opens = on ? teams.filter((k) => !choices.teams?.find((t) => t.key === k)?.members.length) : [];

  async function apply() {
    setBusy(true);
    const res = await save({
      membershipIds: ids,
      ...(what === 'portal' ? { portal: { id: portal, on, role: role || null } } : {}),
      ...(what === 'crm' ? { crm: { projects, ...(choices.crm?.sites.length ? { sites } : {}) } } : {}),
      ...(what === 'teams' ? { teams: on ? { add: teams, remove: [] } : { add: [], remove: teams } } : {}),
    });
    setBusy(false);
    if (!res.ok) return toast(res.error, 'bad');
    const { changed, skipped, outside } = res.data;
    toast(`Saved for ${changed === 1 ? '1 person' : `${changed} people`}.${skipped ? ` ${skipped} left out: admins and management have everything, blocked people nothing.` : ''}${outside ? ` ${outside} open ${outside === 1 ? 'lead is' : 'leads are'} now outside their access: give ${outside === 1 ? 'it' : 'them'} to someone else in the CRM.` : ''}`);
    setWhat(null);
    onClear();
    router.refresh();
  }

  return (
    <>
      <div className="o-savebar" role="region" aria-label="Selected people">
        <strong>{n} selected</strong>
        <div className="o-row pa-many">
          <Button size="small" variant="primary" onClick={() => open('portal')}>Portal access</Button>
          {choices.crm?.ready && choices.crm.projects.length > 0 && <Button size="small" variant="primary" onClick={() => open('crm')}>CRM projects and sites</Button>}
          {!!choices.teams?.length && <Button size="small" variant="primary" onClick={() => open('teams')}>Project teams</Button>}
          <Button size="small" onClick={onClear}>Clear</Button>
        </div>
      </div>
      <ConfirmDialog open={what !== null} title={what === 'crm' ? `CRM projects and sites for ${n}` : what === 'teams' ? `Project teams for ${n}` : `Portal access for ${n}`} confirmLabel={busy ? 'Saving…' : `Save for ${n}`} confirmDisabled={busy || (what === 'teams' && !teams.length)} onCancel={() => setWhat(null)} onConfirm={apply}>
        <div className="o-stack" style={{ gap: 14 }}>
          {what === 'portal' && (
            <>
              <Segmented value={on ? 1 : 0} options={[{ value: 1, label: 'Give access' }, { value: 0, label: 'Remove access' }]} onChange={(v) => setOn(v === 1)} />
              <label className="o-field">Portal<select className="o-select" value={portal} onChange={(e) => (setPortal(e.target.value), setRole(''))}>{data.portals.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
              {on && roles && <label className="o-field">Role in it<select className="o-select" value={role} onChange={(e) => setRole(e.target.value)}><option value="">Keep the role each one has</option>{roles.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select></label>}
            </>
          )}
          {what === 'crm' && choices.crm && (
            <>
              <p className="muted">This replaces the projects and sites each of them has now.</p>
              <SitePicker title="Projects" all="All projects, also new ones" only="Only these projects" none="They would see no project. Tick at least one." options={choices.crm.projects.map((x) => ({ id: x.id, name: x.name, note: x.location }))} value={projects} onChange={setProjects} />
              {choices.crm.sites.length > 0 && <SitePicker title="Property sites" all="Leads from all property sites" only="Only leads from these sites" none="They would get no property site leads. Other leads still come." options={choices.crm.sites.map((s) => ({ id: s, name: s }))} value={sites} onChange={setSites} />}
            </>
          )}
          {what === 'teams' && choices.teams && (
            <>
              <Segmented value={on ? 1 : 0} options={[{ value: 1, label: 'Add to teams' }, { value: 0, label: 'Take off teams' }]} onChange={(v) => (setOn(v === 1), setTeams([]))} />
              <CheckList label="Projects" value={teams} onChange={setTeams} options={choices.teams.filter((t) => on || t.members.length).map((t) => ({ id: t.key, name: `${t.number} ${t.title}`, note: t.members.length ? `Team of ${t.members.length}` : 'Open to everyone' }))} />
              {opens.length > 0 && <p className="pa-warn">{opens.length === 1 ? 'One of these projects is' : `${opens.length} of these projects are`} open to everyone now. After saving, only the team sees {opens.length === 1 ? 'it' : 'them'}.</p>}
            </>
          )}
        </div>
      </ConfirmDialog>
    </>
  );
}
