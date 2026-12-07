-- Project costing. cost_rates: what one hour of a person costs the company (supervisor, crew,
-- engineer, manager…), normal and overtime. Filled by an engineer or manager, and needed before a
-- timesheet with that person's hours can be locked. project_cost_items: costs the GM adds to a
-- project by hand (managers' time, transport, hire, overheads…).
CREATE TABLE IF NOT EXISTS cost_rates (
  company_id uuid NOT NULL REFERENCES companies(id),
  membership_id uuid NOT NULL REFERENCES memberships(id),
  hourly numeric(12,2) NOT NULL CHECK (hourly >= 0),
  overtime numeric(12,2) NOT NULL CHECK (overtime >= 0),
  set_by uuid REFERENCES memberships(id),
  set_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, membership_id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS project_cost_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  project_id uuid NOT NULL REFERENCES projects(id),
  kind text NOT NULL CHECK (kind IN ('manager', 'other')),
  label text NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  added_by uuid REFERENCES memberships(id),
  added_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS project_cost_items_project ON project_cost_items (company_id, project_id);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cost_rates', 'project_cost_items'] LOOP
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
