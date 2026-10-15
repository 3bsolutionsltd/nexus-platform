CREATE TABLE IF NOT EXISTS nexus_communication_rate_limits (
  tenant_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  window_started_at TIMESTAMPTZ NOT NULL,
  request_count INTEGER NOT NULL CHECK (request_count >= 0),
  PRIMARY KEY (tenant_id, channel)
);
