CREATE TABLE IF NOT EXISTS nexus_communication_circuit_states (
  channel text PRIMARY KEY,
  failure_count integer NOT NULL DEFAULT 0,
  opened_at timestamptz,
  probe_in_flight boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);