CREATE TABLE IF NOT EXISTS nexus_integration_circuit_states (
  adapter_id text PRIMARY KEY,
  failure_count integer NOT NULL CHECK (failure_count >= 0),
  opened_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);