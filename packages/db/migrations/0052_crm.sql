-- CRM (EstateDesk): real estate leads, units, bookings, collections, follow-ups and selfie check-in.
-- Every table is crm_*, belongs to one company (RLS) and is used by portals/crm only.
ALTER TABLE company_profile DROP CONSTRAINT IF EXISTS company_profile_industry_check;
--> statement-breakpoint
ALTER TABLE company_profile ADD CONSTRAINT company_profile_industry_check CHECK (industry IN ('manufacturing', 'production', 'realestate'));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_settings (
  company_id uuid PRIMARY KEY REFERENCES companies(id),
  discount_limit numeric(5,2) NOT NULL DEFAULT 2 CHECK (discount_limit >= 0 AND discount_limit <= 25),
  hold_hours integer NOT NULL DEFAULT 48 CHECK (hold_hours BETWEEN 1 AND 720),
  gst_pct numeric(5,2) NOT NULL DEFAULT 5,
  stamp_pct numeric(5,2) NOT NULL DEFAULT 8,
  reg_pct numeric(5,2) NOT NULL DEFAULT 2,
  work_start text NOT NULL DEFAULT '09:30',
  grace_minutes integer NOT NULL DEFAULT 15,
  selfie_required boolean NOT NULL DEFAULT true,
  auto_assign boolean NOT NULL DEFAULT true,
  assign_cursor integer NOT NULL DEFAULT 0,
  booking_no integer NOT NULL DEFAULT 0,
  invoice_no integer NOT NULL DEFAULT 0,
  -- Secret part of the company's lead capture address (rotated from Connect).
  lead_secret text NOT NULL DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  -- WhatsApp Cloud API: number id in clear, token and app secret encrypted by the app.
  wa_phone_id text,
  wa_token text,
  wa_app_secret text,
  legal_name text,
  gstin text,
  address text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  name text NOT NULL,
  location text,
  rera_no text,
  possession text,
  rate numeric(12,2) NOT NULL DEFAULT 0 CHECK (rate >= 0),
  floor_rise numeric(12,2) NOT NULL DEFAULT 0 CHECK (floor_rise >= 0),
  parking_price numeric(14,2) NOT NULL DEFAULT 0 CHECK (parking_price >= 0),
  amenities_price numeric(14,2) NOT NULL DEFAULT 0 CHECK (amenities_price >= 0),
  plan jsonb NOT NULL DEFAULT '[]'::jsonb,
  active boolean NOT NULL DEFAULT true,
  is_sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS crm_projects_name ON crm_projects (company_id, lower(name));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  name text NOT NULL,
  phone text NOT NULL,
  phone_norm text NOT NULL,
  email text,
  source text NOT NULL DEFAULT 'Other',
  project_id uuid REFERENCES crm_projects(id) ON DELETE SET NULL,
  requirement text,
  budget_lakh numeric(10,2),
  stage text NOT NULL DEFAULT 'new' CHECK (stage IN ('new', 'contacted', 'visit', 'negotiation', 'booked', 'lost')),
  interest text NOT NULL DEFAULT 'warm' CHECK (interest IN ('hot', 'warm', 'cold')),
  lost_reason text,
  owner_id uuid REFERENCES memberships(id),
  first_contact_at timestamptz,
  is_sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- One buyer per phone number: a repeat enquiry updates the same lead instead of making a second one.
CREATE UNIQUE INDEX IF NOT EXISTS crm_leads_phone ON crm_leads (company_id, phone_norm);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_leads_list ON crm_leads (company_id, stage, created_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_leads_owner ON crm_leads (company_id, owner_id, stage);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  lead_id uuid NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'system',
  text text NOT NULL,
  by_id uuid REFERENCES memberships(id),
  at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_activities_lead ON crm_activities (lead_id, at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_activities_company ON crm_activities (company_id, at DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  project_id uuid NOT NULL REFERENCES crm_projects(id) ON DELETE CASCADE,
  tower text NOT NULL,
  floor integer NOT NULL DEFAULT 1,
  unit_no text NOT NULL,
  type text NOT NULL,
  area numeric(10,2) NOT NULL CHECK (area > 0),
  facing text,
  price numeric(14,2) CHECK (price > 0),
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'held', 'booked', 'blocked')),
  lead_id uuid REFERENCES crm_leads(id) ON DELETE SET NULL,
  held_by uuid REFERENCES memberships(id),
  hold_until timestamptz
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS crm_units_no ON crm_units (project_id, unit_no);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_units_company ON crm_units (company_id, project_id, status);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_discounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  lead_id uuid NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE,
  unit_id uuid NOT NULL REFERENCES crm_units(id) ON DELETE CASCADE,
  pct numeric(5,2) NOT NULL CHECK (pct > 0 AND pct <= 25),
  reason text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  by_id uuid NOT NULL REFERENCES memberships(id),
  decided_by uuid REFERENCES memberships(id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_discounts_status ON crm_discounts (company_id, status);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  lead_id uuid REFERENCES crm_leads(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES memberships(id),
  kind text NOT NULL DEFAULT 'task' CHECK (kind IN ('call', 'visit', 'meeting', 'task')),
  title text NOT NULL,
  due_at timestamptz NOT NULL,
  done_at timestamptz,
  outcome text,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_tasks_owner ON crm_tasks (company_id, owner_id, due_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_tasks_lead ON crm_tasks (lead_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  number text NOT NULL,
  lead_id uuid NOT NULL REFERENCES crm_leads(id),
  unit_id uuid NOT NULL REFERENCES crm_units(id),
  owner_id uuid REFERENCES memberships(id),
  agreement_value numeric(14,2) NOT NULL,
  gst numeric(14,2) NOT NULL,
  stamp numeric(14,2) NOT NULL,
  registration numeric(14,2) NOT NULL,
  discount_pct numeric(5,2) NOT NULL DEFAULT 0,
  parking integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  cancel_reason text,
  booked_by uuid NOT NULL REFERENCES memberships(id),
  booked_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS crm_bookings_number ON crm_bookings (company_id, number);
--> statement-breakpoint
-- The database itself refuses to sell one unit twice.
CREATE UNIQUE INDEX IF NOT EXISTS crm_bookings_unit ON crm_bookings (unit_id) WHERE status = 'active';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_bookings_lead ON crm_bookings (lead_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_milestones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  booking_id uuid NOT NULL REFERENCES crm_bookings(id) ON DELETE CASCADE,
  position integer NOT NULL,
  name text NOT NULL,
  pct numeric(5,2) NOT NULL,
  taxable numeric(14,2) NOT NULL,
  gst numeric(14,2) NOT NULL,
  invoice_no text,
  invoiced_on date,
  due_on date
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS crm_milestones_booking ON crm_milestones (booking_id, position);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS crm_milestones_invoice ON crm_milestones (company_id, invoice_no) WHERE invoice_no IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  milestone_id uuid NOT NULL REFERENCES crm_milestones(id) ON DELETE CASCADE,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  mode text NOT NULL,
  reference text,
  received_on date NOT NULL,
  by_id uuid NOT NULL REFERENCES memberships(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_receipts_milestone ON crm_receipts (milestone_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  name text NOT NULL,
  body text NOT NULL,
  -- Name and language of the approved template in WhatsApp Manager (needed to write first through the API).
  meta_name text,
  meta_lang text NOT NULL DEFAULT 'en'
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS crm_templates_name ON crm_templates (company_id, lower(name));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  lead_id uuid NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE,
  direction text NOT NULL CHECK (direction IN ('in', 'out')),
  body text NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  error text,
  wa_id text,
  read_at timestamptz,
  by_id uuid REFERENCES memberships(id),
  at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS crm_messages_wa ON crm_messages (company_id, wa_id) WHERE wa_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_messages_lead ON crm_messages (lead_id, at DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  source text,
  project_id uuid REFERENCES crm_projects(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES memberships(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_rules_company ON crm_rules (company_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_sites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  name text NOT NULL,
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  radius_m integer NOT NULL DEFAULT 200 CHECK (radius_m BETWEEN 30 AND 5000)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS crm_sites_company ON crm_sites (company_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_checkins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  membership_id uuid NOT NULL REFERENCES memberships(id),
  day date NOT NULL,
  in_at timestamptz NOT NULL DEFAULT now(),
  out_at timestamptz,
  lat double precision,
  lng double precision,
  accuracy_m integer,
  -- onsite: inside an office or site; away: outside every one; unknown: no location, or no sites set up.
  place text NOT NULL DEFAULT 'unknown' CHECK (place IN ('onsite', 'away', 'unknown')),
  site_name text,
  distance_m integer,
  late boolean NOT NULL DEFAULT false,
  selfie_key text,
  -- False until the selfie finished uploading: the check-in counts only then.
  confirmed boolean NOT NULL DEFAULT false
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS crm_checkins_day ON crm_checkins (company_id, membership_id, day);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS crm_targets (
  company_id uuid NOT NULL REFERENCES companies(id),
  membership_id uuid NOT NULL REFERENCES memberships(id),
  month date NOT NULL,
  bookings integer NOT NULL DEFAULT 0 CHECK (bookings >= 0),
  visits integer NOT NULL DEFAULT 0 CHECK (visits >= 0),
  PRIMARY KEY (membership_id, month)
);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_settings', 'crm_projects', 'crm_leads', 'crm_activities', 'crm_units', 'crm_discounts', 'crm_tasks', 'crm_bookings',
    'crm_milestones', 'crm_receipts', 'crm_templates', 'crm_messages', 'crm_rules', 'crm_sites', 'crm_checkins', 'crm_targets'] LOOP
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
