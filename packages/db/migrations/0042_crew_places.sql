-- Crew places: workers without a login are bought as their own number (CREW_PRICE each), next to
-- the seats. The main subscription pays for `crew` places; more are bought as add-ons.
CREATE TABLE IF NOT EXISTS subscription_crew (
  company_id uuid PRIMARY KEY REFERENCES companies(id),
  crew integer NOT NULL CHECK (crew >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crew_addons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  razorpay_subscription_id text NOT NULL UNIQUE,
  crew integer NOT NULL CHECK (crew > 0),
  status text NOT NULL DEFAULT 'started',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crew_addons_company ON crew_addons (company_id, status);
--> statement-breakpoint
-- A worker on another supervisor's crew sheet too (they work under more than one supervisor).
CREATE TABLE IF NOT EXISTS ts_crew_links (
  company_id uuid NOT NULL REFERENCES companies(id),
  lead_id uuid NOT NULL REFERENCES memberships(id),
  membership_id uuid NOT NULL REFERENCES memberships(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (lead_id, membership_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ts_crew_links_member ON ts_crew_links (company_id, membership_id);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['subscription_crew', 'crew_addons', 'ts_crew_links'] LOOP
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
