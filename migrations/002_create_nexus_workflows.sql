CREATE TABLE IF NOT EXISTS nexus_workflows (
  tenant_id text NOT NULL,
  instance_id text NOT NULL,
  version integer NOT NULL,
  workflow jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, instance_id)
);

CREATE INDEX IF NOT EXISTS nexus_workflows_tenant_updated_idx
  ON nexus_workflows (tenant_id, updated_at DESC);
