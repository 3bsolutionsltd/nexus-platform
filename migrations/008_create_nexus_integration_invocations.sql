CREATE TABLE IF NOT EXISTS nexus_integration_invocations (
  invocation_id text PRIMARY KEY,
  tenant_id text NOT NULL,
  adapter_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'delivered', 'failed')),
  invocation jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS nexus_integration_invocations_tenant_created_idx
  ON nexus_integration_invocations (tenant_id, created_at, invocation_id);