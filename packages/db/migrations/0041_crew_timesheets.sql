-- Crew timesheets: a supervisor enters the week for the workers who report to them.
-- ts_crew_entries records who entered a worker's timesheet (the timesheet stays the worker's own);
-- ts_crew_settings holds whether supervisors may add new workers to their crew themselves.
CREATE TABLE IF NOT EXISTS ts_crew_entries (
  timesheet_id uuid PRIMARY KEY REFERENCES timesheets(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES companies(id),
  entered_by uuid NOT NULL REFERENCES memberships(id),
  entered_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ts_crew_entries_by ON ts_crew_entries (company_id, entered_by, entered_at DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ts_crew_settings (
  company_id uuid PRIMARY KEY REFERENCES companies(id),
  supervisors_add_workers boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- Leave asked for on someone's behalf (a supervisor for a worker without a login, or HR): who asked.
-- A supervisor cannot approve leave they asked for themselves; HR does.
CREATE TABLE IF NOT EXISTS hr_leave_entered (
  leave_id uuid PRIMARY KEY REFERENCES hr_leave_requests(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES companies(id),
  entered_by uuid NOT NULL REFERENCES memberships(id),
  entered_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- "Who reports to me" is read for every crew sheet.
CREATE INDEX IF NOT EXISTS memberships_supervisor ON memberships (company_id, supervisor_id);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ts_crew_entries', 'ts_crew_settings', 'hr_leave_entered'] LOOP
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
