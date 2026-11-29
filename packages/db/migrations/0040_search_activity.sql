-- Search and activity (GM search, Super Admin activity).
-- 1. Similar-name search: trigram indexes on the names people search for.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS users_name_trgm ON users USING gin (name gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS users_email_trgm ON users USING gin (email gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS companies_name_trgm ON companies USING gin (name gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS projects_name_trgm ON projects USING gin (name gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS sales_enquiries_title_trgm ON sales_enquiries USING gin (title gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS prod_work_orders_title_trgm ON prod_work_orders USING gin (title gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS proc_requests_title_trgm ON proc_requests USING gin (title gin_trgm_ops);
--> statement-breakpoint
-- 2. Timelines newest first, per company and per person (the existing indexes are per record).
CREATE INDEX IF NOT EXISTS audit_log_actor_at ON audit_log (company_id, actor_id, at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS audit_log_at ON audit_log (at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS sales_events_by ON sales_events (company_id, by_id, created_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS proc_events_by ON proc_events (company_id, by_id, created_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS prod_events_by ON prod_events (company_id, by_id, created_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS qc_events_by ON qc_events (company_id, by_id, created_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS workflow_tasks_decided ON workflow_tasks (company_id, decided_by, decided_at DESC);
--> statement-breakpoint
-- 3. Super Admin reads the activity log and memberships of every company (read only), so the
--    activity pages can search and page across 10,000 companies without opening each one.
DROP POLICY IF EXISTS super_admin_read ON audit_log;
--> statement-breakpoint
CREATE POLICY super_admin_read ON audit_log FOR SELECT
  USING (EXISTS (SELECT 1 FROM users u WHERE u.id = nullif(current_setting('app.user_id', true), '')::uuid AND u.is_super_admin));
--> statement-breakpoint
DROP POLICY IF EXISTS super_admin_read ON memberships;
--> statement-breakpoint
CREATE POLICY super_admin_read ON memberships FOR SELECT
  USING (EXISTS (SELECT 1 FROM users u WHERE u.id = nullif(current_setting('app.user_id', true), '')::uuid AND u.is_super_admin));
--> statement-breakpoint
-- 4. A person's companies, for Super Admin > Activity > People.
CREATE INDEX IF NOT EXISTS memberships_user ON memberships (user_id);
