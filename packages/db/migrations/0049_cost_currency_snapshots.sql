-- Project costing, part 2. cost_settings: the currency costs are entered and reported in (the GM
-- picks it; default the billing currency). timesheet_costs: the cost per hour a week was locked
-- with, so a later change of someone's cost applies to new weeks and leaves locked ones as they were
-- (a manager can still re-price locked weeks on purpose).
CREATE TABLE IF NOT EXISTS cost_settings (
  company_id uuid PRIMARY KEY REFERENCES companies(id),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  updated_by uuid REFERENCES memberships(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS timesheet_costs (
  timesheet_id uuid PRIMARY KEY REFERENCES timesheets(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES companies(id),
  membership_id uuid NOT NULL REFERENCES memberships(id),
  hourly numeric(12,2) NOT NULL CHECK (hourly >= 0),
  overtime numeric(12,2) NOT NULL CHECK (overtime >= 0),
  set_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS timesheet_costs_person ON timesheet_costs (company_id, membership_id);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cost_settings', 'timesheet_costs'] LOOP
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
