CREATE TABLE IF NOT EXISTS nexus_communication_messages (
  message_id text PRIMARY KEY,
  tenant_id text NOT NULL,
  recipient_id text NOT NULL,
  channel text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'delivered', 'failed', 'blocked')),
  message jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS nexus_communication_messages_tenant_created_idx
  ON nexus_communication_messages (tenant_id, created_at, message_id);
