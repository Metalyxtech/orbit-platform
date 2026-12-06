'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, DataTable, TopBar, useToast } from '@orbit/ui';
import { addSalesOrderProjectsAction, importCsvAction, saveCostCodeAction, saveProjectAction, saveProjectWithCodesAction } from '../../actions';
import type { CsvPreviewRow } from '../../server/admin';
import type { ProjectRow, Manager } from './types';

// Projects and cost codes, with CSV import and per-row preview.

export function ProjectsClient({ projects, managers, fromSales = null }: { projects: ProjectRow[]; managers: Manager[]; fromSales?: { number: string; title: string }[] | null }) {
  const [adding, setAdding] = useState(projects.length === 0);
  const [showClosed, setShowClosed] = useState(false);
  const shown = projects.filter((p) => showClosed || p.status === 'active');
  const closed = projects.length - projects.filter((p) => p.status === 'active').length;

  return (
    <>
      <TopBar crumbs={['Timesheet', 'Company admin', 'Projects and cost codes']}>
        <Button variant="primary" onClick={() => setAdding((a) => !a)}>
          {adding ? 'Close' : 'Add project'}
        </Button>
      </TopBar>
      <div className="o-page">
        <div>
          <h1>Projects and cost codes</h1>
          <p className="muted" style={{ fontSize: 12, margin: '4px 0 0' }}>
            People book hours against a project and a cost code. The project manager approves the project step of the
            workflow.
          </p>
        </div>
        {fromSales && (
          <p className="muted" style={{ fontSize: 12, margin: 0 }}>
            Projects from Sales: each won sales order becomes a project here with the same number and title, and starts with your usual cost codes. Edit them like any other project.
          </p>
        )}
        {fromSales && fromSales.length > 0 && <FromSales orders={fromSales} />}
        {adding && <ProjectForm managers={managers} onDone={() => setAdding(false)} />}
        {projects.length === 0 && !adding && <EmptyProjects />}
        {shown.map((p) => (
          <ProjectPanel key={p.id} project={p} managers={managers} />
        ))}
        {closed > 0 && (
          <button className="o-btn small" style={{ alignSelf: 'flex-start' }} onClick={() => setShowClosed((v) => !v)}>
            {showClosed ? 'Hide closed projects' : `Show ${closed} closed projects`}
          </button>
        )}
        <details className="o-panel">
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Import many from a CSV file</summary>
          <CsvImport />
        </details>
      </div>
    </>
  );
}

/** Won sales orders from before projects came across automatically. */
function FromSales({ orders }: { orders: { number: string; title: string }[] }) {
  const toast = useToast();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function add() {
    setBusy(true);
    const res = await addSalesOrderProjectsAction();
    setBusy(false);
    if (!res.ok) return toast(res.error, 'bad');
    toast(`${res.data.added.length} projects added from Sales. Check their cost codes.`);
    router.refresh();
  }
  const list = orders.slice(0, 5).map((o) => `${o.number} ${o.title}`).join(', ');
  return (
    <div className="o-banner info o-row" style={{ justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
      <span>
        <strong>{orders.length} won sales {orders.length === 1 ? 'order has' : 'orders have'} no project yet:</strong> {list}
        {orders.length > 5 ? ` and ${orders.length - 5} more` : ''}.
      </span>
      <Button size="small" variant="primary" disabled={busy} onClick={add}>
        {busy ? 'Adding…' : orders.length === 1 ? 'Add it as a project' : `Add all ${orders.length} as projects`}
      </Button>
    </div>
  );
}

function EmptyProjects() {
  return <div className="o-panel o-empty">No projects yet. Click Add project to create the first one.</div>;
}

type CodeDraft = { key: number; id?: string; code: string; name: string };
let draftKey = 0;
const blankCode = (): CodeDraft => ({ key: ++draftKey, code: '', name: '' });

/** Add project / Edit project: the project and its cost codes in one form, saved together. */
function ProjectForm({ managers, project, onDone }: { managers: Manager[]; project?: ProjectRow; onDone: () => void }) {
  const toast = useToast();
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [code, setCode] = useState(project?.code ?? '');
  const [name, setName] = useState(project?.name ?? '');
  const [pmId, setPmId] = useState(project?.pmId ?? '');
  const [codes, setCodes] = useState<CodeDraft[]>(() => [...(project?.codes ?? []).map((c) => ({ key: ++draftKey, id: c.id, code: c.code, name: c.name })), blankCode()]);
  const off = new Set((project?.codes ?? []).filter((c) => !c.active).map((c) => c.id));

  const edit = (key: number, patch: Partial<CodeDraft>) => setCodes((list) => list.map((c) => (c.key === key ? { ...c, ...patch } : c)));
  const remove = (key: number) => setCodes((list) => (list.length > 1 ? list.filter((c) => c.key !== key) : [blankCode()]));
  const filled = codes.filter((c) => c.code.trim() && c.name.trim().length >= 2).length;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const res = await saveProjectWithCodesAction({
      project: { id: project?.id, code, name, pmId: pmId || null },
      codes: codes.map(({ id, code, name }) => ({ id, code, name })),
    });
    setSaving(false);
    if (!res.ok) return toast(res.error, 'bad');
    toast(project ? 'Project and cost codes saved.' : res.data.codes ? `Project added with ${res.data.codes} cost ${res.data.codes === 1 ? 'code' : 'codes'}.` : 'Project added. Add its cost codes when ready.');
    onDone();
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="o-panel o-stack ts-projform" style={{ gap: 14 }}>
      <div className="o-panel-head" style={{ margin: 0 }}>
        <h2 style={{ margin: 0 }}>{project ? `Edit ${project.code}` : 'New project'}</h2>
        <span className="faint" style={{ fontSize: 12 }}>
          Step 1: the project · Step 2: its cost codes
        </span>
      </div>
      <div className="o-form-row">
        <label className="o-field">
          Project code
          <input className="o-input" required maxLength={40} value={code} onChange={(e) => setCode(e.target.value)} placeholder="J07567" autoFocus={!project} />
        </label>
        <label className="o-field" style={{ flex: 2 }}>
          Project name
          <input className="o-input" required minLength={2} maxLength={160} value={name} onChange={(e) => setName(e.target.value)} placeholder="Loch Striven Platform" />
        </label>
        <label className="o-field">
          Project manager
          <select className="o-select" value={pmId} onChange={(e) => setPmId(e.target.value)}>
            <option value="">None (company admin approves)</option>
            {managers.map((m) => (
              <option key={m.membershipId} value={m.membershipId}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="ts-projform-codes">
        <div className="o-row" style={{ justifyContent: 'space-between' }}>
          <strong style={{ fontSize: 13 }}>Cost codes</strong>
          <span className="faint" style={{ fontSize: 12 }}>
            What the hours are for, e.g. 5120 Fabrication. Press Enter in a description to add the next line.
          </span>
        </div>
        <div className="ts-codegrid ts-codegrid-head" aria-hidden>
          <span>Code</span>
          <span>Description</span>
          <span />
        </div>
        {codes.map((c, i) => (
          <div key={c.key} className="ts-codegrid">
            <input className="o-input" data-col="code" aria-label={`Cost code ${i + 1}`} placeholder="5120" maxLength={40} value={c.code} onChange={(e) => edit(c.key, { code: e.target.value })} />
            <input
              className="o-input"
              aria-label={`Cost code ${i + 1} description`}
              placeholder="Fabrication, structural steel"
              maxLength={160}
              value={c.name}
              onChange={(e) => edit(c.key, { name: e.target.value })}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                const form = e.currentTarget.form;
                if (i === codes.length - 1) setCodes((list) => [...list, blankCode()]);
                // Next line's code box (the new one appears on the next frame).
                requestAnimationFrame(() => form?.querySelectorAll<HTMLInputElement>('.ts-codegrid input[data-col="code"]')[i + 1]?.focus());
              }}
            />
            <span className="o-row" style={{ gap: 6, justifyContent: 'flex-end' }}>
              {c.id && off.has(c.id) && <span className="o-chip">Off</span>}
              {c.id ? (
                <span className="faint" style={{ fontSize: 11 }}>
                  Saved
                </span>
              ) : (
                <button type="button" className="o-btn small" aria-label={`Remove line ${i + 1}`} onClick={() => remove(c.key)}>
                  Remove
                </button>
              )}
            </span>
          </div>
        ))}
        <button type="button" className="o-btn small" style={{ alignSelf: 'flex-start' }} onClick={() => setCodes((list) => [...list, blankCode()])}>
          + Add another cost code
        </button>
      </div>

      <div className="o-row">
        <Button variant="primary" type="submit" disabled={saving}>
          {saving ? 'Saving…' : project ? 'Save project and codes' : filled ? `Add project with ${filled} cost ${filled === 1 ? 'code' : 'codes'}` : 'Add project'}
        </Button>
        <Button onClick={onDone}>Cancel</Button>
        {managers.length === 0 && (
          <span className="faint" style={{ fontSize: 12 }}>
            Tip: give someone the Project manager role on Users to pick them here.
          </span>
        )}
      </div>
    </form>
  );
}

function ProjectPanel({ project: p, managers }: { project: ProjectRow; managers: Manager[] }) {
  const toast = useToast();
  const router = useRouter();
  const [editing, setEditing] = useState(false);

  async function setStatus(status: 'active' | 'closed') {
    const res = await saveProjectAction({ id: p.id, code: p.code, name: p.name, pmId: p.pmId, status });
    if (!res.ok) return toast(res.error, 'bad');
    toast(status === 'closed' ? 'Project closed. It no longer appears in timesheets.' : 'Project reopened.');
    router.refresh();
  }
  async function saveCode(input: { id?: string; code: string; name: string; active?: boolean }) {
    const res = await saveCostCodeAction({ ...input, projectId: p.id });
    if (!res.ok) {
      toast(res.error, 'bad');
      return false;
    }
    router.refresh();
    return true;
  }

  if (editing) return <ProjectForm managers={managers} project={p} onDone={() => setEditing(false)} />;
  return (
    <div className="o-panel flush" style={{ opacity: p.status === 'active' ? 1 : 0.7 }}>
      <div className="o-panel-head" style={{ padding: '12px 16px 0', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h2 style={{ margin: 0 }}>
            {p.code} <span style={{ fontWeight: 400 }}>{p.name}</span>
          </h2>
          <div className="faint" style={{ fontSize: 12 }}>
            Project manager: {p.pm} · {p.costCodes} active cost codes
          </div>
        </div>
        <div className="o-row">
          {p.status !== 'active' && <span className="o-chip">Closed</span>}
          <Button size="small" onClick={() => setEditing(true)}>
            Edit
          </Button>
          {p.status === 'active' ? (
            <Button size="small" onClick={() => setStatus('closed')}>
              Close project
            </Button>
          ) : (
            <Button size="small" onClick={() => setStatus('active')}>
              Reopen
            </Button>
          )}
        </div>
      </div>
      <div className="o-scroll">
        <table className="o-table">
          <thead>
            <tr>
              <th style={{ width: 140 }}>Cost code</th>
              <th>Description</th>
              <th style={{ width: 110 }}>Status</th>
              <th style={{ width: 170 }} />
            </tr>
          </thead>
          <tbody>
            {p.codes.map((c) => (
              <CostCodeLine key={c.id} code={c} onSave={saveCode} />
            ))}
            {p.status === 'active' && <AddCostCodeRow onAdd={(code, name) => saveCode({ code, name })} />}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** One cost code in the project table: Edit turns it into inputs in place; Turn off hides it from new entries. */
function CostCodeLine({ code: c, onSave }: { code: ProjectRow['codes'][number]; onSave: (input: { id?: string; code: string; name: string; active?: boolean }) => Promise<boolean> }) {
  const [editing, setEditing] = useState(false);
  const [code, setCode] = useState(c.code);
  const [name, setName] = useState(c.name);
  const [saving, setSaving] = useState(false);
  const ok = code.trim() && name.trim().length >= 2;
  async function save() {
    setSaving(true);
    const done = await onSave({ id: c.id, code, name });
    setSaving(false);
    if (done) setEditing(false);
  }
  if (editing)
    return (
      <tr>
        <td>
          <input className="o-input" aria-label="Cost code" value={code} maxLength={40} onChange={(e) => setCode(e.target.value)} autoFocus />
        </td>
        <td>
          <input
            className="o-input"
            aria-label="Cost code description"
            value={name}
            maxLength={160}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && ok) save();
              if (e.key === 'Escape') setEditing(false);
            }}
          />
        </td>
        <td />
        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
          <Button size="small" variant="primary" disabled={saving || !ok} onClick={save}>
            Save
          </Button>{' '}
          <Button size="small" onClick={() => (setCode(c.code), setName(c.name), setEditing(false))}>
            Cancel
          </Button>
        </td>
      </tr>
    );
  return (
    <tr style={{ opacity: c.active ? 1 : 0.6 }}>
      <td>
        <strong>{c.code}</strong>
      </td>
      <td>{c.name}</td>
      <td>{c.active ? <span className="o-chip ok">Active</span> : <span className="o-chip">Off</span>}</td>
      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
        <Button size="small" onClick={() => setEditing(true)}>
          Edit
        </Button>{' '}
        <Button size="small" onClick={() => onSave({ id: c.id, code: c.code, name: c.name, active: !c.active })}>
          {c.active ? 'Turn off' : 'Turn on'}
        </Button>
      </td>
    </tr>
  );
}

function AddCostCodeRow({ onAdd }: { onAdd: (code: string, name: string) => Promise<boolean> }) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  async function add() {
    setSaving(true);
    const ok = await onAdd(code, name);
    setSaving(false);
    if (ok) {
      setCode('');
      setName('');
    }
  }
  return (
    <tr>
      <td>
        <input className="o-input" aria-label="New cost code" placeholder="5120" value={code} maxLength={40} onChange={(e) => setCode(e.target.value)} />
      </td>
      <td>
        <input
          className="o-input"
          aria-label="New cost code description"
          placeholder="Fabrication, structural steel"
          value={name}
          maxLength={160}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && code.trim() && name.trim().length >= 2) add();
          }}
        />
      </td>
      <td />
      <td style={{ textAlign: 'right' }}>
        <Button size="small" variant="primary" disabled={saving || !code.trim() || name.trim().length < 2} onClick={add}>
          Add code
        </Button>
      </td>
    </tr>
  );
}

function CsvImport() {
  const toast = useToast();
  const router = useRouter();
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<CsvPreviewRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function check() {
    const res = await importCsvAction({ csv, dryRun: true });
    if (!res.ok) return toast(res.error, 'bad');
    setError('error' in res.data ? (res.data.error ?? null) : null);
    setPreview(res.data.preview);
  }
  async function doImport() {
    const res = await importCsvAction({ csv, dryRun: false });
    if (!res.ok) return toast(res.error, 'bad');
    if (!res.data.ok) return setPreview(res.data.preview);
    toast(`Imported ${res.data.imported} rows.`);
    setCsv('');
    setPreview(null);
    router.refresh();
  }
  const bad = preview?.some((p) => p.errors.length) ?? true;

  return (
    <div className="o-stack" style={{ gap: 10, marginTop: 12 }}>
      <p className="muted" style={{ fontSize: 12, margin: 0 }}>
        Columns: project_code, project_name, pm_email, cost_code, cost_code_name. Existing projects and cost codes are updated.
      </p>
      <input
        type="file"
        accept=".csv,text/csv"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) setCsv(await f.text());
          setPreview(null);
        }}
      />
      <textarea
        className="o-textarea"
        style={{ minHeight: 140, fontFamily: 'monospace', fontSize: 12 }}
        value={csv}
        placeholder="project_code,project_name,pm_email,cost_code,cost_code_name"
        onChange={(e) => {
          setCsv(e.target.value);
          setPreview(null);
        }}
      />
      <div className="o-row">
        <Button disabled={!csv.trim()} onClick={check}>
          Preview
        </Button>
        <Button variant="primary" disabled={!preview || bad} onClick={doImport}>
          Import
        </Button>
      </div>
      {error && <div className="o-banner bad">{error}</div>}
      {preview && (
        <div style={{ maxHeight: 300, overflow: 'auto' }}>
          <DataTable
            rows={preview}
            rowKey={(p) => String(p.line)}
            columns={[
              { key: 'l', header: 'Line', render: (p) => p.line },
              { key: 'p', header: 'Project', render: (p) => p.projectCode },
              { key: 'c', header: 'Cost code', render: (p) => p.costCode },
              {
                key: 'e',
                header: 'Check',
                render: (p) => (p.errors.length ? <span style={{ color: 'var(--bad)' }}>{p.errors.join('; ')}</span> : <span className="o-chip ok">OK</span>),
              },
            ]}
          />
        </div>
      )}
    </div>
  );
}
