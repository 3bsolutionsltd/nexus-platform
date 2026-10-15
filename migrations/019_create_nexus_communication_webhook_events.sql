CREATE TABLE IF NOT EXISTS nexus_communication_webhook_events (
  tenant_id text NOT NULL,
  event_id text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, event_id)
);
