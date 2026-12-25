import { eq } from 'drizzle-orm';
import { INDUSTRIES } from '@orbit/core';
import { LANGUAGES, LANGUAGE_REGIONS } from '@orbit/core/i18n';
import { allowedLanguages, companyLanguages } from '@orbit/core/i18n-store';
import { getDb } from '@orbit/core/next';
import { shownEmail } from '@orbit/core/no-login';
import { companies, companyProfile, withTenant } from '@orbit/db';
import { StatusChip } from '@orbit/ui';
import { enterCompanyAction } from '@/support-actions';
import { approveCompanyAction, approveMemberAction, resetSandboxAction, setAllowedLanguagesAction, setCompanyBlockedAction, setCompanyIndustryAction, setMemberBlockedAction, setStageAction } from '../actions';
import { addCompanyAdminAction } from '../billing-actions';
import { fmtDate, memberStatusChip, ROLE_LABEL, type loadMemberPortals, type loadPortals, type Person } from '../data';
import { MemberPortals } from '../MemberPortals';
import { MAX_COMPANY_ADMINS } from '../new-company';
import { RemoveMemberButton } from '../RemoveMemberButton';
import { ResetButton } from '../ResetButton';

// Parts of a company's Super Admin page, shared by the manufacturing and the CRM version of it.

type Company = typeof companies.$inferSelect;

/** Languages: Super Admin's limit (null = all), what that allows, and what the company uses now. */
export async function loadLanguages(companyId: string, userId: string) {
  return withTenant(await getDb(), { companyId, userId }, async (tx) => {
    // A savepoint: before migration 0039 the column is missing and this reads as "no limit".
    const [row] = await tx
      .transaction((sp) => sp.select({ allowed: companyProfile.allowedLanguages }).from(companyProfile).where(eq(companyProfile.companyId, companyId)))
      .catch(() => [] as { allowed: string[] | null }[]);
    return { limit: row?.allowed ?? null, allowed: await allowedLanguages(tx, companyId), inUse: await companyLanguages(tx, companyId) };
  });
}

/** Approve, enter, block or reset, for the page header (inside a form). */
export function StatusButtons({ c, canEnter }: { c: Company; canEnter: boolean }) {
  return (
    <>
      {c.status === 'pending' && (
        <button className="o-btn small ok" formAction={approveCompanyAction.bind(null, c.id)}>
          Approve company
        </button>
      )}
      {c.status === 'active' && canEnter && (
        <button className="o-btn small primary" formAction={enterCompanyAction.bind(null, c.id)}>
          Enter company as admin
        </button>
      )}
      {c.status === 'active' && (
        <button className="o-btn small danger" formAction={setCompanyBlockedAction.bind(null, c.id, true)}>
          Block company
        </button>
      )}
      {c.status === 'suspended' && (
        <button className="o-btn small ok" formAction={setCompanyBlockedAction.bind(null, c.id, false)}>
          Unblock company
        </button>
      )}
      {c.stage === 'sandbox' && c.status === 'active' && (
        <ResetButton companyName={c.name} action={resetSandboxAction.bind(null, c.id)} />
      )}
    </>
  );
}

export function PeoplePanel({ c, people, portals, rows }: { c: Company; people: Person[]; portals: Awaited<ReturnType<typeof loadPortals>>; rows: Awaited<ReturnType<typeof loadMemberPortals>> }) {
  return (
    <div className="o-panel flush" id="people">
      <div className="o-panel-head" style={{ padding: '12px 16px 0' }}>
        <h2>
          People <span className="faint" style={{ fontSize: 12, fontWeight: 400 }}>{people.length}</span>
        </h2>
      </div>
      <div className="o-scroll">
      <table className="o-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Email</th>
            <th>Role</th>
            <th>Portals</th>
            <th>Status</th>
            <th>Joined</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {people.map((m) => (
            <tr key={m.id}>
              <td>
                {m.name}
                {m.title && <div className="faint" style={{ fontSize: 11 }}>{m.title}</div>}
              </td>
              <td>{shownEmail(m.email)}</td>
              <td>{ROLE_LABEL[m.role]}</td>
              <td>
                <MemberPortals
                  companyId={c.id}
                  membershipId={m.id}
                  role={m.role}
                  memberStatus={m.status}
                  companyPortals={portals}
                  rows={rows}
                />
              </td>
              <td>
                <StatusChip status={memberStatusChip(m.status)} />
              </td>
              <td>{fmtDate(m.joinedAt)}</td>
              <td>
                <form className="o-row" style={{ justifyContent: 'flex-end' }}>
                  {m.status === 'pending' && c.status === 'active' && (
                    <button className="o-btn small ok" formAction={approveMemberAction.bind(null, c.id, m.id)}>
                      Approve
                    </button>
                  )}
                  {m.status === 'disabled' ? (
                    <button className="o-btn small" formAction={setMemberBlockedAction.bind(null, c.id, m.id, false)}>
                      Unblock
                    </button>
                  ) : (
                    <button className="o-btn small danger" formAction={setMemberBlockedAction.bind(null, c.id, m.id, true)}>
                      Block
                    </button>
                  )}
                  <RemoveMemberButton companyId={c.id} membershipId={m.id} name={m.name} company={c.name} />
                </form>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      {people.length === 0 && <div className="o-empty">Nobody has joined yet.</div>}
    </div>
  );
}

export function AdminsPanel({ c, admins, added, error }: { c: Company; admins: Person[]; added: boolean; error?: string }) {
  return (
    <div className="o-panel">
      <div className="o-panel-head">
        <h2>
          Company admins{' '}
          <span className="faint" style={{ fontSize: 12, fontWeight: 400 }}>
            {admins.length} of {MAX_COMPANY_ADMINS}
          </span>
        </h2>
      </div>
      {added && <div className="o-banner ok">Admin added. They can sign in with their email and have the same access as the other admin.</div>}
      {error && (
        <div className="o-banner bad" role="alert">
          {error}
        </div>
      )}
      <ul style={{ margin: '0 0 8px', paddingLeft: 18 }}>
        {admins.map((a) => (
          <li key={a.id}>
            {a.name} <span className="faint">({a.email})</span>
          </li>
        ))}
        {admins.length === 0 && <li className="faint">No company admin yet</li>}
      </ul>
      {admins.length < MAX_COMPANY_ADMINS ? (
        <form action={addCompanyAdminAction.bind(null, c.id)} className="o-stack" style={{ gap: 8 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8 }}>
            <label className="o-field">
              Name
              <input className="o-input" name="name" required minLength={2} maxLength={120} />
            </label>
            <label className="o-field">
              Email
              <input className="o-input" name="email" type="email" required maxLength={200} />
            </label>
            <label className="o-field">
              Job title
              <input className="o-input" name="title" maxLength={100} placeholder="Company admin" />
            </label>
          </div>
          <div className="o-row" style={{ justifyContent: 'flex-end' }}>
            <button className="o-btn small primary" type="submit">
              Add admin
            </button>
          </div>
          <p className="faint" style={{ fontSize: 12, margin: 0 }}>
            Both admins have the same access. Someone already in the company is promoted to admin.
          </p>
        </form>
      ) : (
        <p className="faint" style={{ fontSize: 12, margin: 0 }}>
          This company has the maximum of {MAX_COMPANY_ADMINS} admins. Remove one to add another.
        </p>
      )}
    </div>
  );
}

export function TypePanel({ c, industry }: { c: Company; industry: string }) {
  return (
    <div className="o-panel">
      <div className="o-panel-head">
        <h2>Company type</h2>
      </div>
      <form className="o-seg" role="group" aria-label="Company type">
        {INDUSTRIES.map((i) => (
          <button key={i.id} aria-pressed={industry === i.id} formAction={setCompanyIndustryAction.bind(null, c.id, i.id)}>
            {i.name}
          </button>
        ))}
      </form>
      <p className="faint" style={{ fontSize: 12, marginBottom: 0 }}>
        {INDUSTRIES.find((i) => i.id === industry)?.detail}. Decides which portals, forms and subscription plans the company sees.
      </p>
    </div>
  );
}

export function LanguagesPanel({ c, l }: { c: Company; l: Awaited<ReturnType<typeof loadLanguages>> }) {
  return (
    <div className="o-panel">
      <div className="o-panel-head">
        <h2>Languages allowed</h2>
      </div>
      <p className="faint" style={{ fontSize: 12, marginTop: 0 }}>
        {l.limit === null ? 'No limit: the company admin can offer any language.' : `${l.allowed.length} allowed.`} In use: {l.inUse.map((code) => LANGUAGES.find((x) => x.code === code)?.name).join(', ')}.
        English is always available.
      </p>
      <form action={setAllowedLanguagesAction.bind(null, c.id)} style={{ display: 'grid', gap: 8 }}>
        {LANGUAGE_REGIONS.filter((r) => r.codes.some((x) => x !== 'en')).map((r) => (
          <fieldset key={r.name} style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="muted" style={{ fontSize: 12, marginBottom: 4 }}>
              {r.name}
            </legend>
            <div className="o-row" style={{ gap: '4px 12px', flexWrap: 'wrap' }}>
              {r.codes
                .filter((x) => x !== 'en')
                .map((x) => {
                  const lang = LANGUAGES.find((y) => y.code === x)!;
                  return (
                    <label key={`${r.name}-${x}`} style={{ fontSize: 13, display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                      <input type="checkbox" name="lang" value={x} defaultChecked={l.limit === null || l.allowed.includes(x as never)} />
                      {lang.name}
                    </label>
                  );
                })}
            </div>
          </fieldset>
        ))}
        <div className="o-row" style={{ gap: 8 }}>
          <button className="o-btn small primary" type="submit">
            Save allowed languages
          </button>
          <button className="o-btn small" type="submit" name="all" value="1">
            Allow all
          </button>
        </div>
      </form>
    </div>
  );
}

export function StagePanel({ c }: { c: Company }) {
  return (
    <div className="o-panel">
      <div className="o-panel-head">
        <h2>Stage</h2>
      </div>
      <form className="o-seg" role="group" aria-label="Stage">
        {(['sandbox', 'pilot', 'live'] as const).map((st) => (
          <button key={st} aria-pressed={c.stage === st} formAction={setStageAction.bind(null, c.id, st)}>
            {st[0].toUpperCase() + st.slice(1)}
          </button>
        ))}
      </form>
      <p className="faint" style={{ fontSize: 12, marginBottom: 0 }}>
        Sandbox only emails verified test addresses and can be reset.
      </p>
    </div>
  );
}
