CREATE TABLE IF NOT EXISTS nexus_executions (
  execution_id text PRIMARY KEY,
  tenant_id text NOT NULL,
  idempotency_key text,
  execution jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS nexus_executions_tenant_created_idx
  ON nexus_executions (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS nexus_executions_state_idx
  ON nexus_executions ((execution->>'state'));
