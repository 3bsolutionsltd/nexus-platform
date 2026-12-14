ALTER TABLE nexus_organizations
  ADD COLUMN IF NOT EXISTS updated_by text;

ALTER TABLE nexus_onboarding_events
  DROP CONSTRAINT IF EXISTS nexus_onboarding_events_event_type_check;

ALTER TABLE nexus_onboarding_events
  ADD CONSTRAINT nexus_onboarding_events_event_type_check
  CHECK (event_type IN ('created', 'activated', 'suspended', 'archived'));
