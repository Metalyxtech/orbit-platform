import { createPoolDb } from '../src';

/**
 * Deletes the demo space for good: every row of the demo company (slug demo-works) in every table,
 * the company itself, and the demo accounts (demo|... ids) that belong to no other company.
 * Run as the owner role:  DATABASE_OWNER_URL=... pnpm db:demo-delete
 */
const url = process.env.DATABASE_OWNER_URL;
if (!url) throw new Error('DATABASE_OWNER_URL is not set');
const pool = createPoolDb(url).$client;

const one = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows;
const [company] = await one(`select id, name from companies where slug = 'demo-works'`);
if (!company) {
  console.log('No demo space found: nothing to delete');
  await pool.end();
  process.exit(0);
}
console.log(`Deleting demo space "${company.name}"`);
const tables = (
  await one(
    `select table_name from information_schema.columns where table_schema = 'public' and column_name = 'company_id' and table_name <> 'companies' and table_name in (select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE')`,
  )
).map((r) => r.table_name as string);

// Tables without company_id that point at rows of the company (e.g. legal_copies → legal_acceptances).
const children = (await one(
  `
  select kcu.table_name as child, kcu.column_name as col, ccu.table_name as parent, ccu.column_name as pcol
  from information_schema.table_constraints tc
  join information_schema.key_column_usage kcu on kcu.constraint_name = tc.constraint_name and kcu.table_schema = tc.table_schema
  join information_schema.constraint_column_usage ccu on ccu.constraint_name = tc.constraint_name and ccu.table_schema = tc.table_schema
  where tc.constraint_type = 'FOREIGN KEY' and tc.table_schema = 'public'
    and ccu.table_name = any($1) and kcu.table_name <> all($1) and kcu.table_name not in ('companies', 'users')`,
  [tables],
)) as { child: string; col: string; parent: string; pcol: string }[];

const client = await pool.connect();
try {
  await client.query('begin');
  for (const c of children) await client.query(`delete from "${c.child}" where "${c.col}" in (select "${c.pcol}" from "${c.parent}" where company_id = $1)`, [company.id]);
  // Tables refer to each other: delete in passes until every table is empty for this company.
  let left = [...tables];
  for (let pass = 0; left.length && pass < 30; pass++) {
    const next: string[] = [];
    for (const t of left) {
      await client.query('savepoint s');
      try {
        await client.query(`delete from "${t}" where company_id = $1`, [company.id]);
        await client.query('release savepoint s');
      } catch {
        await client.query('rollback to savepoint s');
        next.push(t);
      }
    }
    if (next.length === left.length) throw new Error(`Could not delete from: ${next.join(', ')}`);
    left = next;
  }
  await client.query('delete from companies where id = $1', [company.id]);
  // Demo accounts in no other company; one still referenced elsewhere is kept (harmless: it cannot sign in).
  const ids = (await client.query(`select id from users u where u.workos_user_id like 'demo|%' and not exists (select 1 from memberships m where m.user_id = u.id)`)).rows.map((r) => r.id as string);
  let gone = { rowCount: 0 };
  for (const id of ids) {
    await client.query('savepoint u');
    try {
      await client.query('delete from users where id = $1', [id]);
      await client.query('release savepoint u');
      gone = { rowCount: gone.rowCount + 1 };
    } catch {
      await client.query('rollback to savepoint u');
    }
  }
  await client.query('commit');
  console.log(`Demo space deleted (${tables.length} tables checked, ${gone.rowCount} demo accounts removed)`);
} catch (err) {
  await client.query('rollback');
  console.error('Nothing was deleted:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
