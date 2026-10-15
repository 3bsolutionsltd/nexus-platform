CREATE TABLE IF NOT EXISTS nexus_worker_capacity (
  tenant_id text NOT NULL,
  instance_id text NOT NULL,
  worker_id text NOT NULL,
  capacity integer NOT NULL CHECK (capacity > 0),
  active integer NOT NULL DEFAULT 0 CHECK (active >= 0 AND active <= capacity),
  heartbeat_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, instance_id, worker_id)
);

CREATE INDEX IF NOT EXISTS nexus_worker_capacity_selection_idx
  ON nexus_worker_capacity (tenant_id, active, capacity, worker_id, instance_id);
