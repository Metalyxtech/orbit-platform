-- Which projects and property sites a person may work with in the CRM. No row = everything.
-- One row per person, so deleting a project or a site never opens the others to them.
CREATE TABLE IF NOT EXISTS crm_access (
  membership_id uuid PRIMARY KEY REFERENCES memberships(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES companies(id),
  -- Project ids; empty (null) = all projects, also ones added later.
  projects uuid[],
  -- Names of property sites (99acres, Bayut...); empty (null) = all of them.
  sites text[],
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_access_company ON crm_access (company_id);
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE crm_access ENABLE ROW LEVEL SECURITY;
  ALTER TABLE crm_access FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS tenant_isolation ON crm_access;
  CREATE POLICY tenant_isolation ON crm_access USING (company_id = nullif(current_setting('app.company_id', true), '')::uuid) WITH CHECK (company_id = nullif(current_setting('app.company_id', true), '')::uuid);
  DROP POLICY IF EXISTS workers_all ON crm_access;
  CREATE POLICY workers_all ON crm_access TO orbit_worker USING (true) WITH CHECK (true);
  DROP POLICY IF EXISTS owner_all ON crm_access;
  EXECUTE format('CREATE POLICY owner_all ON crm_access TO %I USING (true) WITH CHECK (true)', current_user);
  GRANT SELECT, INSERT, UPDATE, DELETE ON crm_access TO orbit_app, orbit_worker;
END $$;
