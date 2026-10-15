CREATE TABLE IF NOT EXISTS nexus_workflow_timers (
  tenant_id text NOT NULL,
  timer_id text NOT NULL,
  due_at timestamptz NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'claimed')),
  claimed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, timer_id)
);

CREATE INDEX IF NOT EXISTS nexus_workflow_timers_due_idx
  ON nexus_workflow_timers (tenant_id, due_at, timer_id)
  WHERE status = 'pending';