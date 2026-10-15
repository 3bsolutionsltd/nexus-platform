ALTER TABLE nexus_token_revocations
  ADD COLUMN IF NOT EXISTS revoked_by text,
  ADD COLUMN IF NOT EXISTS reason text;