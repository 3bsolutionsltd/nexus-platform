ALTER TABLE nexus_integration_invocations
  DROP CONSTRAINT IF EXISTS nexus_integration_invocations_status_check;

ALTER TABLE nexus_integration_invocations
  ADD CONSTRAINT nexus_integration_invocations_status_check
  CHECK (status IN ('pending', 'delivered', 'failed', 'dead_letter'));