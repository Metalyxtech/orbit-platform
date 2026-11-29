import { and, asc, eq, ne, or, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { SessionContext } from '@orbit/core';
import { memberships, procRequests, prodWorkOrders, projects, salesEnquiries, salesOrders, users, type Tx } from '@orbit/db';
import { reachOf, within } from './access';

// Type-ahead search for people and projects. Matches, best first:
//   1. the name starts with what was typed ("ra" -> Rahul),
//   2. a word in it starts with it ("men" -> Rahul Menon),
//   3. a code or number contains it (J075 -> J07567),
//   4. similar spelling of any word, from 3 letters (rahool -> Rahul), using Postgres trigrams.

export type HitKind = 'person' | 'job' | 'project' | 'wo' | 'pr';
export interface Hit {
  kind: HitKind;
  id: string;
  title: string;
  sub: string;
  href: string;
}

/** One kind of result in a savepoint: a portal whose tables are not there yet gives no results. */
async function part<T>(tx: Tx, fn: (sp: Tx) => Promise<T[]>): Promise<T[]> {
  try {
    return await tx.transaction((sp) => fn(sp as unknown as Tx));
  } catch (err) {
    const code = (err as { code?: string })?.code ?? (err as { cause?: { code?: string } })?.cause?.code;
    if (code === '42P01' || code === '42703') return [];
    throw err;
  }
}

let trigrams: boolean | undefined;
async function hasTrigrams(tx: Tx) {
  if (trigrams === undefined) {
    const r = await tx.execute(sql`select exists(select 1 from pg_extension where extname = 'pg_trgm') as on`);
    trigrams = Boolean((r as unknown as { rows: { on: boolean }[] }).rows?.[0]?.on ?? (r as unknown as { on: boolean }[])[0]?.on);
  }
  return trigrams;
}

const clean = (q: string) => q.trim().replace(/\s+/g, ' ').slice(0, 60);
const like = (q: string) => q.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Matches on a name column (and optional code columns), and a rank: lower is better. */
function matcher(
  q: string,
  fuzzy: boolean,
  name: PgColumn,
  codes: PgColumn[] = [],
  /** Columns matched from the start only (email). */
  prefixes: PgColumn[] = [],
) {
  const p = like(q);
  const conds: SQL[] = [
    sql`${name} ILIKE ${`${p}%`}`,
    sql`${name} ILIKE ${`% ${p}%`}`,
    // Codes and numbers (J07567, WO-1005) match anywhere, from 2 characters.
    ...(q.length >= 2 ? codes.map((c) => sql`${c} ILIKE ${`%${p}%`}`) : []),
    ...prefixes.map((c) => sql`${c} ILIKE ${`${p}%`}`),
  ];
  if (fuzzy && q.length >= 3) conds.push(sql`${q} <% ${name}`);
  const where = or(...conds)!;
  const rank = sql<number>`(CASE WHEN ${name} ILIKE ${`${p}%`} THEN 0 WHEN ${name} ILIKE ${`% ${p}%`} THEN 1 ${codes.length ? sql`WHEN ${or(...codes.map((c) => sql`${c} ILIKE ${`%${p}%`}`))} THEN 2` : sql``} ELSE 3 END)`;
  const score = fuzzy ? sql<number>`word_similarity(${q}, ${name})` : sql<number>`0`;
  return { where, rank, score };
}

export async function search(tx: Tx, ctx: SessionContext, raw: string, perKind = 6): Promise<Hit[]> {
  const q = clean(raw);
  if (!q) return [];
  const fuzzy = await hasTrigrams(tx);
  // A misspelt word (rahool) still finds the name (Rahul): word similarity from 0.35, using the index.
  if (fuzzy) await tx.execute(sql`select set_config('pg_trgm.word_similarity_threshold', '0.35', true)`);
  const reach = await reachOf(tx, ctx);

  const pm = matcher(q, fuzzy, users.name, [], [users.email]);
  const people = await tx
    .select({
      id: memberships.id,
      name: users.name,
      title: memberships.title,
      role: memberships.role,
      rank: pm.rank,
      score: pm.score,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.companyId, ctx.companyId), ne(memberships.status, 'removed'), pm.where, within(reach, memberships.id, reach.people)))
    .orderBy(pm.rank, sql`${pm.score} desc`, asc(users.name))
    .limit(perKind);

  const jm = matcher(q, fuzzy, salesEnquiries.title, [salesEnquiries.number]);
  const orderMatch = sql`exists (select 1 from ${salesOrders} o where o.enquiry_id = ${salesEnquiries.id} and o.number ilike ${`%${like(q)}%`})`;
  const inReach = reach.all
    ? sql`true`
    : reach.orders.size
      ? sql`exists (select 1 from ${salesOrders} o where o.enquiry_id = ${salesEnquiries.id} and o.id in (${sql.join(
          [...reach.orders].map((o) => sql`${o}::uuid`),
          sql`, `,
        )}))`
      : sql`false`;
  const jobs = await part(tx, (sp) =>
    sp
      .select({
        id: salesEnquiries.id,
        title: salesEnquiries.title,
        number: salesEnquiries.number,
        stage: salesEnquiries.stage,
        order: sql<string | null>`(select string_agg(o.number, ', ') from ${salesOrders} o where o.enquiry_id = ${salesEnquiries.id})`,
      })
      .from(salesEnquiries)
      .where(and(eq(salesEnquiries.companyId, ctx.companyId), or(jm.where, orderMatch), inReach))
      .orderBy(jm.rank, sql`${jm.score} desc`, asc(salesEnquiries.number))
      .limit(perKind),
  );

  const prm = matcher(q, fuzzy, projects.name, [projects.code]);
  const projs = await part(tx, (sp) =>
    sp
      .select({
        id: projects.id,
        name: projects.name,
        code: projects.code,
        rank: prm.rank,
        score: prm.score,
      })
      .from(projects)
      .where(and(eq(projects.companyId, ctx.companyId), prm.where, within(reach, projects.id, reach.projects)))
      .orderBy(prm.rank, sql`${prm.score} desc`, asc(projects.name))
      .limit(perKind),
  );

  const wm = matcher(q, fuzzy, prodWorkOrders.title, [prodWorkOrders.number]);
  const wos = await part(tx, (sp) =>
    sp
      .select({
        id: prodWorkOrders.id,
        title: prodWorkOrders.title,
        number: prodWorkOrders.number,
        status: prodWorkOrders.status,
        rank: wm.rank,
        score: wm.score,
      })
      .from(prodWorkOrders)
      .where(and(eq(prodWorkOrders.companyId, ctx.companyId), wm.where, within(reach, prodWorkOrders.salesOrderId, reach.orders)))
      .orderBy(wm.rank, sql`${wm.score} desc`, asc(prodWorkOrders.number))
      .limit(perKind),
  );

  const rm = matcher(q, fuzzy, procRequests.title, [procRequests.number, procRequests.poNo, procRequests.project]);
  const prs = await part(tx, (sp) =>
    sp
      .select({
        id: procRequests.id,
        title: procRequests.title,
        number: procRequests.number,
        po: procRequests.poNo,
        project: procRequests.project,
        stage: procRequests.stage,
        rank: rm.rank,
        score: rm.score,
      })
      .from(procRequests)
      .where(
        and(
          eq(procRequests.companyId, ctx.companyId),
          rm.where,
          reach.all ? sql`true` : or(eq(procRequests.requesterId, ctx.membershipId), within(reach, sql`${procRequests.header}->>'_order'`, reach.orders)),
        ),
      )
      .orderBy(rm.rank, sql`${rm.score} desc`, asc(procRequests.number))
      .limit(perKind),
  );

  const ROLE: Record<string, string> = {
    employee: 'Employee',
    supervisor: 'Supervisor',
    project_manager: 'Project manager',
    management: 'Management',
    company_admin: 'Company admin',
  };
  return [
    ...people.map((p) => ({
      kind: 'person' as const,
      id: p.id,
      title: p.name,
      sub: p.title ?? ROLE[p.role] ?? p.role,
      href: `/manage/search/person/${p.id}`,
    })),
    ...projs.map((p) => ({
      kind: 'project' as const,
      id: p.id,
      title: p.name,
      sub: `Project ${p.code}`,
      href: `/manage/search/project/project/${p.id}`,
    })),
    ...jobs.map((j) => ({
      kind: 'job' as const,
      id: j.id,
      title: j.title,
      sub: [j.number, j.order, j.stage].filter(Boolean).join(' · '),
      href: `/manage/search/project/job/${j.id}`,
    })),
    ...wos.map((w) => ({
      kind: 'wo' as const,
      id: w.id,
      title: w.title,
      sub: `${w.number} · ${w.status}`,
      href: `/manage/search/project/wo/${w.id}`,
    })),
    ...prs.map((p) => ({
      kind: 'pr' as const,
      id: p.id,
      title: p.title,
      sub: [p.number, p.po, p.project].filter(Boolean).join(' · '),
      href: `/manage/search/project/pr/${p.id}`,
    })),
  ];
}
