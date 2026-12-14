CREATE TABLE IF NOT EXISTS nexus_authorization_assignment_events (
  event_id text PRIMARY KEY,
  assignment_id text NOT NULL REFERENCES nexus_authorization_role_assignments (assignment_id),
  tenant_id text NOT NULL CHECK (tenant_id ~ '^TNT-[A-Z0-9]{8}$'),
  event_type text NOT NULL CHECK (event_type IN ('assigned')),
  actor_subject text NOT NULL CHECK (length(trim(actor_subject)) > 0),
  reason text NOT NULL CHECK (length(trim(reason)) > 0),
  trace_id text NOT NULL CHECK (length(trim(trace_id)) > 0),
  event_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS nexus_authorization_assignment_events_tenant_time
  ON nexus_authorization_assignment_events (tenant_id, event_at DESC);
