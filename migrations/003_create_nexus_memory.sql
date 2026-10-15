CREATE TABLE IF NOT EXISTS nexus_memory (
  tenant_id text NOT NULL,
  memory_key text NOT NULL,
  value jsonb NOT NULL,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, memory_key)
);

CREATE INDEX IF NOT EXISTS nexus_memory_expiry_idx
  ON nexus_memory (expires_at)
  WHERE expires_at IS NOT NULL;
