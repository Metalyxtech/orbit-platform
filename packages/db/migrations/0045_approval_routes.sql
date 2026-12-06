-- Approval workflows (Company admin > Approval workflows).
-- hr_settings holds how leave is approved: 'either' (the supervisor or HR, whoever decides first),
-- 'supervisor' (only the supervisor; HR when someone has none), 'hr' (only HR), or 'supervisor_hr'
-- (the supervisor signs off, then HR approves).
-- hr_leave_endorsed records that supervisor sign-off; the leave stays pending until HR decides.
CREATE TABLE IF NOT EXISTS hr_settings (
  company_id uuid PRIMARY KEY REFERENCES companies(id),
  leave_route text NOT NULL DEFAULT 'either',
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS hr_leave_endorsed (
  leave_id uuid PRIMARY KEY REFERENCES hr_leave_requests(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES companies(id),
  endorsed_by uuid NOT NULL REFERENCES memberships(id),
  endorsed_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hr_settings', 'hr_leave_endorsed'] LOOP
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
