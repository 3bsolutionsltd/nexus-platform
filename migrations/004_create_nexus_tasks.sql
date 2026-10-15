CREATE TABLE IF NOT EXISTS nexus_tasks (
  tenant_id text NOT NULL,
  task_id text NOT NULL,
  worker_id text,
  task jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_flight')),
  enqueued_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  PRIMARY KEY (tenant_id, task_id)
);

CREATE INDEX IF NOT EXISTS nexus_tasks_pending_idx
  ON nexus_tasks (tenant_id, enqueued_at, task_id)
  WHERE status = 'pending';