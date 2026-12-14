ALTER TABLE nexus_departments
  ADD COLUMN IF NOT EXISTS updated_by text;

ALTER TABLE nexus_department_events
  DROP CONSTRAINT IF EXISTS nexus_department_events_event_type_check;

ALTER TABLE nexus_department_events
  ADD CONSTRAINT nexus_department_events_event_type_check
  CHECK (event_type IN ('created', 'activated', 'suspended', 'archived'));
