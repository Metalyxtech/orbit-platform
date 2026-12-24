-- CRM subscriptions by size (people and property sites), and one connection per property site.
CREATE TABLE IF NOT EXISTS crm_plans (
  company_id uuid PRIMARY KEY REFERENCES companies(id),
  people integer NOT NULL CHECK (people > 0),
  -- Property sites the plan includes; empty = all of them.
  sites integer CHECK (sites >= 0),
  -- A smaller plan that starts when the paid period ends: { people, sites, from }.
  next jsonb,
  -- An upgrade paid up front: { amount, from, until }. Its unused days count towards the next upgrade.
  paid jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_portals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  site text NOT NULL,
  name text NOT NULL,
  -- The key in this site's own lead address: it says which site a lead came from.
  secret text NOT NULL DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  state text NOT NULL DEFAULT 'chosen' CHECK (state IN ('chosen', 'waiting', 'connected')),
  asked_at timestamptz,
  connected_at timestamptz,
  tested_at timestamptz,
  last_at timestamptz,
  leads integer NOT NULL DEFAULT 0,
  owner_id uuid REFERENCES memberships(id),
  -- What the site calls each project: { "Lakeview, Kakkanad": project id or null }.
  listings jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- The last delivery that could not be used (field names only, never a buyer's details).
  problem text,
  problem_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS crm_portals_name ON crm_portals (company_id, lower(name));
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_plans', 'crm_portals'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (company_id = nullif(current_setting(''app.company_id'', true), '''')::uuid) WITH CHECK (company_id = nullif(current_setting(''app.company_id'', true), '''')::uuid)', t);
    EXECUTE format('DROP POLICY IF EXISTS workers_all ON %I', t);
    EXECUTE format('CREATE POLICY workers_all ON %I TO orbit_worker USING (true) WITH CHECK (true)', t);
    EXECUTE format('DROP POLICY IF EXISTS owner_all ON %I', t);
    EXECUTE format('CREATE POLICY owner_all ON %I TO %I USING (true) WITH CHECK (true)', t, current_user);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO orbit_app, orbit_worker', t);
  END LOOP;
END $$;
