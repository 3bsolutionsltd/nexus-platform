CREATE TABLE IF NOT EXISTS nexus_departments (
  tenant_id text NOT NULL,
  institution_id text NOT NULL CHECK (length(trim(institution_id)) > 0),
  department_id text NOT NULL CHECK (length(trim(department_id)) > 0),
  department_name text NOT NULL CHECK (length(trim(department_name)) > 0),
  parent_department_id text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'archived')),
  created_by text NOT NULL CHECK (length(trim(created_by)) > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, institution_id, department_id),
  FOREIGN KEY (tenant_id, institution_id)
    REFERENCES nexus_institutions (tenant_id, institution_id),
  FOREIGN KEY (tenant_id, institution_id, parent_department_id)
    REFERENCES nexus_departments (tenant_id, institution_id, department_id),
  CHECK (parent_department_id IS NULL OR length(trim(parent_department_id)) > 0),
  CHECK (parent_department_id IS NULL OR parent_department_id <> department_id)
);

CREATE INDEX IF NOT EXISTS nexus_departments_tenant_institution_status
  ON nexus_departments (tenant_id, institution_id, status, department_id);

CREATE TABLE IF NOT EXISTS nexus_department_events (
  event_id text PRIMARY KEY,
  tenant_id text NOT NULL,
  institution_id text NOT NULL,
  department_id text NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('created')),
  actor_subject text NOT NULL CHECK (length(trim(actor_subject)) > 0),
  reason text NOT NULL CHECK (length(trim(reason)) > 0),
  trace_id text NOT NULL CHECK (length(trim(trace_id)) > 0),
  event_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, institution_id, department_id)
    REFERENCES nexus_departments (tenant_id, institution_id, department_id)
);

CREATE INDEX IF NOT EXISTS nexus_department_events_tenant_time
  ON nexus_department_events (tenant_id, institution_id, event_at DESC);
