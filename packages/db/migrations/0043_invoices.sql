-- Subscription invoices: the seller's details (Metalyx Technologies, set by Super Admin), each
-- company's billing details, the invoices themselves, and the running invoice number per year.

-- One row: who issues the invoices. Everyone can read it (it is printed on every invoice); only a
-- Super Admin can change it.
CREATE TABLE IF NOT EXISTS invoice_seller (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  legal_name text NOT NULL DEFAULT 'Metalyx Technologies',
  address text,
  state_code text,
  country text NOT NULL DEFAULT 'India',
  gstin text,
  pan text,
  lut_arn text,
  sac text NOT NULL DEFAULT '998314',
  email text,
  phone text,
  website text,
  number_prefix text NOT NULL DEFAULT 'MX',
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
INSERT INTO invoice_seller (id) VALUES (1) ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE invoice_seller ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE invoice_seller FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS read_all ON invoice_seller;
--> statement-breakpoint
CREATE POLICY read_all ON invoice_seller FOR SELECT USING (true);
--> statement-breakpoint
DROP POLICY IF EXISTS super_admin_write ON invoice_seller;
--> statement-breakpoint
CREATE POLICY super_admin_write ON invoice_seller FOR UPDATE
  USING (EXISTS (SELECT 1 FROM users u WHERE u.id = nullif(current_setting('app.user_id', true), '')::uuid AND u.is_super_admin))
  WITH CHECK (EXISTS (SELECT 1 FROM users u WHERE u.id = nullif(current_setting('app.user_id', true), '')::uuid AND u.is_super_admin));
--> statement-breakpoint
DROP POLICY IF EXISTS owner_all ON invoice_seller;
--> statement-breakpoint
DO $$ BEGIN EXECUTE format('CREATE POLICY owner_all ON invoice_seller TO %I USING (true) WITH CHECK (true)', current_user); END $$;
--> statement-breakpoint
GRANT SELECT, UPDATE ON invoice_seller TO orbit_app, orbit_worker;
--> statement-breakpoint
-- The running number per financial year ("26-27"), shared by every company so numbers never repeat.
CREATE TABLE IF NOT EXISTS invoice_counters (
  fy text PRIMARY KEY,
  last integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON invoice_counters TO orbit_app, orbit_worker;
--> statement-breakpoint
-- The company's details printed on its invoices (company admin keeps them).
CREATE TABLE IF NOT EXISTS company_billing_details (
  company_id uuid PRIMARY KEY REFERENCES companies(id),
  legal_name text,
  address text,
  state_code text,
  country text NOT NULL DEFAULT 'India',
  gstin text,
  billing_email text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS billing_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  number text NOT NULL UNIQUE,
  issued_at timestamptz NOT NULL DEFAULT now(),
  razorpay_payment_id text NOT NULL UNIQUE,
  razorpay_subscription_id text,
  currency text NOT NULL,
  taxable numeric(14,2) NOT NULL,
  tax numeric(14,2) NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL,
  doc jsonb NOT NULL,
  emailed_to text[] NOT NULL DEFAULT '{}'::text[],
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS billing_invoices_company ON billing_invoices (company_id, issued_at DESC);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['company_billing_details', 'billing_invoices'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (company_id = nullif(current_setting(''app.company_id'', true), '''')::uuid) WITH CHECK (company_id = nullif(current_setting(''app.company_id'', true), '''')::uuid)', t);
    EXECUTE format('DROP POLICY IF EXISTS workers_all ON %I', t);
    EXECUTE format('CREATE POLICY workers_all ON %I TO orbit_worker USING (true) WITH CHECK (true)', t);
    EXECUTE format('DROP POLICY IF EXISTS owner_all ON %I', t);
    EXECUTE format('CREATE POLICY owner_all ON %I TO %I USING (true) WITH CHECK (true)', t, current_user);
    -- Super Admin reads every company's invoices (read only).
    EXECUTE format('DROP POLICY IF EXISTS super_admin_read ON %I', t);
    EXECUTE format('CREATE POLICY super_admin_read ON %I FOR SELECT USING (EXISTS (SELECT 1 FROM users u WHERE u.id = nullif(current_setting(''app.user_id'', true), '''')::uuid AND u.is_super_admin))', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO orbit_app, orbit_worker', t);
    EXECUTE format('GRANT SELECT ON %I TO orbit_reports', t);
  END LOOP;
END $$;
