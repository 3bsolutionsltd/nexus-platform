ALTER TABLE nexus_communication_messages
  DROP CONSTRAINT IF EXISTS nexus_communication_messages_status_check;

ALTER TABLE nexus_communication_messages
  ADD CONSTRAINT nexus_communication_messages_status_check
  CHECK (status IN ('pending', 'delivered', 'failed', 'blocked', 'dead_letter'));