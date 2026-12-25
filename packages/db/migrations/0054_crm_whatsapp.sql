-- WhatsApp messages included in a CRM plan. New tables only: the CRM keeps working until this has run.
CREATE TABLE IF NOT EXISTS crm_whatsapp (
  company_id uuid PRIMARY KEY REFERENCES companies(id),
  -- The number is in SteelConnect360's Meta account, so SteelConnect360 pays Meta and the plan's credits apply.
  hosted boolean NOT NULL DEFAULT false,
  -- Credits a month agreed with this client; empty = what its plan includes.
  credits integer CHECK (credits >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- One row for each message sent on credits. It stays when a lead is deleted: Meta was still paid.
CREATE TABLE IF NOT EXISTS crm_credits (
  message_id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES companies(id),
  credits integer NOT NULL CHECK (credits >= 0),
  template text,
  -- What Meta billed it as; empty until Meta says.
  category text,
  at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_credits_company ON crm_credits (company_id, at);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_whatsapp', 'crm_credits'] LOOP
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
