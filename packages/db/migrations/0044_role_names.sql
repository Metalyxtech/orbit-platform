-- Role names: the company admin's own names for company roles and portal roles (e.g. Management
-- shown as "GM" or "Owner"). Only the shown name changes; permissions stay with the role.
ALTER TABLE company_profile ADD COLUMN IF NOT EXISTS role_names jsonb NOT NULL DEFAULT '{}'::jsonb;
