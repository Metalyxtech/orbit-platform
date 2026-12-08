-- Help desk: company admins ask SteelConnect360 (chat with files); Super Admin answers from
-- Super Admin > Helpdesk. One thread per question, its messages and files.
-- Super Admin reads every company's threads through super_admin_read (like migration 0040), so the
-- Helpdesk inbox pages and counts across 100,000 companies by index; replies are written in the
-- company's own scope (tenant_isolation).
CREATE TABLE IF NOT EXISTS help_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  subject text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_by uuid REFERENCES memberships(id),
  created_name text NOT NULL,
  -- Who wrote last: 'company' (waiting on SteelConnect360) or 'support' (waiting on the company).
  last_from text NOT NULL DEFAULT 'company' CHECK (last_from IN ('company', 'support')),
  last_preview text NOT NULL DEFAULT '',
  last_message_at timestamptz NOT NULL DEFAULT now(),
  -- Messages the other side has not opened yet.
  support_unread integer NOT NULL DEFAULT 0 CHECK (support_unread >= 0),
  company_unread integer NOT NULL DEFAULT 0 CHECK (company_unread >= 0),
  message_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS help_threads_company ON help_threads (company_id, last_message_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS help_threads_inbox ON help_threads (status, last_message_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS help_threads_unread ON help_threads (last_message_at DESC) WHERE support_unread > 0;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS help_threads_needs ON help_threads (last_message_at) WHERE status = 'open' AND last_from = 'company';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS help_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL REFERENCES help_threads(id),
  company_id uuid NOT NULL REFERENCES companies(id),
  from_side text NOT NULL CHECK (from_side IN ('company', 'support')),
  author_name text NOT NULL,
  author_user_id uuid REFERENCES users(id),
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS help_messages_thread ON help_messages (thread_id, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS help_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES help_messages(id),
  thread_id uuid NOT NULL REFERENCES help_threads(id),
  company_id uuid NOT NULL REFERENCES companies(id),
  s3_key text NOT NULL,
  file_name text NOT NULL,
  content_type text NOT NULL,
  size_bytes bigint NOT NULL,
  uploaded boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS help_files_thread ON help_files (thread_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS help_threads_subject_trgm ON help_threads USING gin (subject gin_trgm_ops);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['help_threads', 'help_messages', 'help_files'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (company_id = nullif(current_setting(''app.company_id'', true), '''')::uuid)
         WITH CHECK (company_id = nullif(current_setting(''app.company_id'', true), '''')::uuid)', t);
    EXECUTE format('DROP POLICY IF EXISTS super_admin_read ON %I', t);
    EXECUTE format(
      'CREATE POLICY super_admin_read ON %I FOR SELECT
         USING (EXISTS (SELECT 1 FROM users u WHERE u.id = nullif(current_setting(''app.user_id'', true), '''')::uuid AND u.is_super_admin))', t);
    EXECUTE format('DROP POLICY IF EXISTS workers_all ON %I', t);
    EXECUTE format('CREATE POLICY workers_all ON %I TO orbit_worker USING (true) WITH CHECK (true)', t);
    EXECUTE format('DROP POLICY IF EXISTS owner_all ON %I', t);
    EXECUTE format('CREATE POLICY owner_all ON %I TO %I USING (true) WITH CHECK (true)', t, current_user);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO orbit_app, orbit_worker', t);
    EXECUTE format('GRANT SELECT ON %I TO orbit_reports', t);
  END LOOP;
END $$;
