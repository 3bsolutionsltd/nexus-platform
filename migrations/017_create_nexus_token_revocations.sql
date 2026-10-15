CREATE TABLE IF NOT EXISTS nexus_token_revocations (
  token_id text PRIMARY KEY,
  revoked_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz
);

CREATE INDEX IF NOT EXISTS nexus_token_revocations_expires_at_idx
  ON nexus_token_revocations (expires_at);