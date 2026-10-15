CREATE UNIQUE INDEX IF NOT EXISTS nexus_integration_invocations_event_idx
  ON nexus_integration_invocations (tenant_id, adapter_id, (invocation->>'eventId'))
  WHERE (invocation->>'eventId') IS NOT NULL;
