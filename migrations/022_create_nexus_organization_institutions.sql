CREATE TABLE IF NOT EXISTS nexus_organizations (
  tenant_id text PRIMARY KEY CHECK (tenant_id ~ '^TNT-[A-Z0-9]{8}$'),
  organization_name text NOT NULL CHECK (length(trim(organization_name)) > 0),
  environment text NOT NULL CHECK (environment IN ('development', 'pilot', 'production')),
  status text NOT NULL DEFAULT 'onboarding' CHECK (status IN ('onboarding', 'active', 'suspended', 'archived')),
  created_by text NOT NULL CHECK (length(trim(created_by)) > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS nexus_institutions (
  institution_id text NOT NULL CHECK (length(trim(institution_id)) > 0),
  tenant_id text NOT NULL REFERENCES nexus_organizations (tenant_id),
  institution_name text NOT NULL CHECK (length(trim(institution_name)) > 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'archived')),
  created_by text NOT NULL CHECK (length(trim(created_by)) > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, institution_id)
);

CREATE INDEX IF NOT EXISTS nexus_institutions_tenant_status
  ON nexus_institutions (tenant_id, status, institution_id);

CREATE TABLE IF NOT EXISTS nexus_onboarding_events (
  event_id text PRIMARY KEY,
  tenant_id text NOT NULL CHECK (tenant_id ~ '^TNT-[A-Z0-9]{8}$'),
  entity_type text NOT NULL CHECK (entity_type IN ('organization', 'institution')),
  entity_id text NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('created')),
  actor_subject text NOT NULL CHECK (length(trim(actor_subject)) > 0),
  reason text NOT NULL CHECK (length(trim(reason)) > 0),
  trace_id text NOT NULL CHECK (length(trim(trace_id)) > 0),
  event_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS nexus_onboarding_events_tenant_time
  ON nexus_onboarding_events (tenant_id, event_at DESC);
