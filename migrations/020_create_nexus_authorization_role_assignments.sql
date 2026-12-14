CREATE TABLE IF NOT EXISTS nexus_authorization_role_assignments (
  assignment_id text PRIMARY KEY,
  tenant_id text NOT NULL CHECK (tenant_id ~ '^TNT-[A-Z0-9]{8}$'),
  institution_id text,
  principal_type text NOT NULL CHECK (principal_type IN ('human', 'digital_worker')),
  subject text NOT NULL CHECK (length(trim(subject)) > 0),
  role_id text NOT NULL CHECK (length(trim(role_id)) > 0),
  canon_release text NOT NULL CHECK (canon_release ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
  assigned_by text NOT NULL CHECK (length(trim(assigned_by)) > 0),
  assigned_at timestamptz NOT NULL DEFAULT now(),
  CHECK (institution_id IS NULL OR length(trim(institution_id)) > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS nexus_authorization_role_assignments_identity
  ON nexus_authorization_role_assignments (
    tenant_id,
    subject,
    principal_type,
    role_id,
    COALESCE(institution_id, ''),
    canon_release
  );
