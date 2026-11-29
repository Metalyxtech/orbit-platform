import { sql, type SQL } from 'drizzle-orm';
import { getDb } from '@orbit/core/next';
import { withTenant, type Tx } from '@orbit/db';
import { actionLabel } from '../history';

// Super Admin > Activity across the whole platform. Everything is searched, counted and paged in
// the database (50 rows at a time, by index), so it stays quick with 10,000 companies and 100,000
// people. Super Admin reads other companies' activity through the read-only super_admin_read
// policies (migration 0040); nothing here can change a company.

const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
export const PAGE = 50;

/** Runs a read as the signed-in Super Admin (app.user_id is what the read policies check). */
export async function asSuperAdmin<T>(userId: string, fn: (tx: Tx) => Promise<T>) {
  return withTenant(await getDb(), { companyId: NO_COMPANY, userId }, fn);
}

const rows = <T>(r: unknown) => ((r as { rows?: T[] }).rows ?? (r as T[])) as T[];
const clean = (q: string | undefined) => (q ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
const like = (q: string) => q.replace(/[\\%_]/g, (c) => `\\${c}`);

let trigrams: boolean | undefined;
async function fuzzy(tx: Tx) {
  if (trigrams === undefined) trigrams = Boolean(rows<{ on: boolean }>(await tx.execute(sql`select exists(select 1 from pg_extension where extname = 'pg_trgm') as on`))[0]?.on);
  return trigrams;
}

/** Name filter: starts with, a word starts with, or (from 3 letters) a similar spelling. */
async function nameMatch(tx: Tx, col: SQL, q: string, also: SQL[] = []): Promise<SQL> {
  if (!q) return sql`true`;
  const p = like(q);
  const parts = [sql`${col} ilike ${`${p}%`}`, sql`${col} ilike ${`% ${p}%`}`, ...also];
  if (q.length >= 3 && (await fuzzy(tx))) {
    await tx.execute(sql`select set_config('pg_trgm.word_similarity_threshold', '0.35', true)`);
    parts.push(sql`${q} <% ${col}`);
  }
  return sql`(${sql.join(parts, sql` or `)})`;
}

export type CompanySort = 'name' | 'recent' | 'busy';
export interface CompanyRow {
  id: string;
  name: string;
  stage: string;
  status: string;
  createdAt: string;
  people: number;
  lastAt: string | null;
  month: number;
}

/**
 * Companies, 50 at a time. By name: keyset paging (after = last name and id), so page 200 is as
 * quick as page 1. By last activity or by activity this month: offset paging over an index lookup
 * per company.
 */
export async function companyPage(tx: Tx, f: { q?: string; sort?: CompanySort; after?: string; page?: number }) {
  const q = clean(f.q);
  const where = await nameMatch(tx, sql`c.name`, q, q ? [sql`c.slug ilike ${`${like(q)}%`}`] : []);
  const sort = f.sort ?? 'name';
  const [afterName, afterId] = (f.after ?? '').split('\u0001');
  const keyset = sort === 'name' && afterId ? sql`and (c.name, c.id) > (${afterName}, ${afterId}::uuid)` : sql``;
  const order = sort === 'recent' ? sql`last_at desc nulls last, c.name` : sort === 'busy' ? sql`month desc, c.name` : sql`c.name, c.id`;
  const offset = sort === 'name' ? 0 : Math.max(0, (f.page ?? 1) - 1) * PAGE;
  const list = rows<CompanyRow & { created_at: Date; last_at: Date | null }>(
    await tx.execute(sql`
      select c.id, c.name, c.stage::text as stage, c.status::text as status, c.created_at,
        (select count(*)::int from memberships m where m.company_id = c.id and m.status::text <> 'removed') as people,
        (select max(a.at) from audit_log a where a.company_id = c.id) as last_at,
        (select count(*)::int from audit_log a where a.company_id = c.id and a.at > now() - interval '30 days') as month
      from companies c
      where ${where} ${keyset}
      order by ${order}
      limit ${PAGE + 1} offset ${offset}`),
  ).map((r) => ({
    id: r.id,
    name: r.name,
    stage: r.stage,
    status: r.status,
    createdAt: new Date(r.created_at).toISOString(),
    people: Number(r.people),
    lastAt: r.last_at ? new Date(r.last_at).toISOString() : null,
    month: Number(r.month),
  }));
  const more = list.length > PAGE;
  const shown = list.slice(0, PAGE);
  const last = shown[shown.length - 1];
  const total = rows<{ n: number }>(await tx.execute(sql`select count(*)::int as n from companies c where ${where}`))[0]?.n ?? 0;
  return { rows: shown, total: Number(total), next: more ? (sort === 'name' ? { after: `${last.name}\u0001${last.id}` } : { page: (f.page ?? 1) + 1 }) : null };
}

export interface PersonRow {
  id: string;
  name: string;
  email: string;
  superAdmin: boolean;
  companies: number;
  companyNames: string;
  lastAt: string | null;
}

/** People across every company, 50 at a time, by name (keyset paging). */
export async function peoplePage(tx: Tx, f: { q?: string; after?: string }) {
  const q = clean(f.q);
  const where = await nameMatch(tx, sql`u.name`, q, q ? [sql`u.email ilike ${`${like(q)}%`}`] : []);
  const [afterName, afterId] = (f.after ?? '').split('\u0001');
  const keyset = afterId ? sql`and (u.name, u.id) > (${afterName}, ${afterId}::uuid)` : sql``;
  const list = rows<{ id: string; name: string; email: string; is_super_admin: boolean; companies: number; company_names: string | null; last_at: Date | null }>(
    await tx.execute(sql`
      select u.id, u.name, u.email, u.is_super_admin,
        (select count(*)::int from memberships m where m.user_id = u.id and m.status::text <> 'removed') as companies,
        (select string_agg(c.name, ', ' order by c.name) from (select c.name from memberships m join companies c on c.id = m.company_id where m.user_id = u.id and m.status::text <> 'removed' order by c.name limit 3) c) as company_names,
        (select max(a.at) from memberships m join audit_log a on a.company_id = m.company_id and a.actor_id = m.id where m.user_id = u.id) as last_at
      from users u
      where ${where} ${keyset}
      order by u.name, u.id
      limit ${PAGE + 1}`),
  ).map((r) => ({
    id: r.id,
    name: r.name,
    email: r.email,
    superAdmin: r.is_super_admin,
    companies: Number(r.companies),
    companyNames: r.company_names ?? '',
    lastAt: r.last_at ? new Date(r.last_at).toISOString() : null,
  }));
  const more = list.length > PAGE;
  const shown = list.slice(0, PAGE);
  const last = shown[shown.length - 1];
  const total = rows<{ n: number }>(await tx.execute(sql`select count(*)::int as n from users u where ${where}`))[0]?.n ?? 0;
  return { rows: shown, total: Number(total), next: more ? `${last.name}\u0001${last.id}` : null };
}

export interface FeedRow {
  id: string;
  at: string;
  companyId: string;
  company: string;
  who: string | null;
  area: string;
  label: string;
  details: string[];
}

/** What is happening across the platform right now, newest first (the change log of every company). */
export async function platformFeed(tx: Tx, f: { before?: string; q?: string }) {
  const before = f.before && !Number.isNaN(Date.parse(f.before)) ? sql`and a.at < ${new Date(f.before)}` : sql``;
  const q = clean(f.q);
  const byCompany = q ? sql`and c.name ilike ${`%${like(q)}%`}` : sql``;
  const list = rows<{ id: string; at: Date; company_id: string; company: string; who: string | null; action: string; data: unknown }>(
    await tx.execute(sql`
      select a.id, a.at, a.company_id, c.name as company, u.name as who, a.action, a.data
      from audit_log a
      join companies c on c.id = a.company_id
      left join memberships m on m.id = a.actor_id
      left join users u on u.id = m.user_id
      where true ${before} ${byCompany}
      order by a.at desc
      limit ${PAGE + 1}`),
  ).map((r) => {
    const l = actionLabel(r.action, r.data);
    return { id: r.id, at: new Date(r.at).toISOString(), companyId: r.company_id, company: r.company, who: r.who, area: l.area, label: l.label, details: l.details };
  });
  const more = list.length > PAGE;
  const shown = list.slice(0, PAGE);
  return { rows: shown, next: more ? shown[shown.length - 1].at : null };
}

/** A person's companies, with their role and status there. */
export async function personCompanies(tx: Tx, userId: string) {
  return rows<{ membership_id: string; company_id: string; company: string; role: string; title: string | null; status: string; joined: Date }>(
    await tx.execute(sql`
      select m.id as membership_id, c.id as company_id, c.name as company, m.role::text as role, m.title, m.status::text as status, m.created_at as joined
      from memberships m join companies c on c.id = m.company_id
      where m.user_id = ${userId}::uuid
      order by c.name`),
  );
}
