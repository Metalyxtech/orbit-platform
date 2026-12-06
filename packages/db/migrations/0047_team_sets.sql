-- Team sets (Home > Project teams): a saved group of people who work together, e.g. "Team A,
-- fabrication": a supervisor and their crew, the engineer and the manager above them. A project
-- takes a set in one click. `trade` is the production form the team works to (steel fabrication,
-- rebar…): work orders for its projects start on that form.
CREATE TABLE IF NOT EXISTS team_sets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  name text NOT NULL,
  trade text,
  member_ids uuid[] NOT NULL DEFAULT '{}',
  created_by uuid REFERENCES memberships(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS team_sets_name ON team_sets (company_id, lower(name));
--> statement-breakpoint
-- The set a project's team came from, and the trade its work orders start on.
ALTER TABLE project_teams ADD COLUMN IF NOT EXISTS team_set_id uuid REFERENCES team_sets(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE project_teams ADD COLUMN IF NOT EXISTS trade text;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['team_sets'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (company_id = nullif(current_setting(''app.company_id'', true), '''')::uuid) WITH CHECK (company_id = nullif(current_setting(''app.company_id'', true), '''')::uuid)', t);
    EXECUTE format('DROP POLICY IF EXISTS workers_all ON %I', t);
    EXECUTE format('CREATE POLICY workers_all ON %I TO orbit_worker USING (true) WITH CHECK (true)', t);
    EXECUTE format('DROP POLICY IF EXISTS owner_all ON %I', t);
    EXECUTE format('CREATE POLICY owner_all ON %I TO %I USING (true) WITH CHECK (true)', t, current_user);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO orbit_app, orbit_worker', t);
    EXECUTE format('GRANT SELECT ON %I TO orbit_reports', t);
  END LOOP;
END $$;
