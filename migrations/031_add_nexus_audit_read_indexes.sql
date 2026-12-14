CREATE INDEX IF NOT EXISTS nexus_authorization_assignment_events_assignment_time
  ON nexus_authorization_assignment_events (tenant_id, assignment_id, event_at DESC);

CREATE INDEX IF NOT EXISTS nexus_onboarding_events_entity_time
  ON nexus_onboarding_events (tenant_id, entity_type, entity_id, event_at DESC);

CREATE INDEX IF NOT EXISTS nexus_department_events_department_time
  ON nexus_department_events (tenant_id, institution_id, department_id, event_at DESC);
