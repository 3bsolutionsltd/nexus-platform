ALTER TABLE nexus_authorization_role_assignments
  ADD COLUMN IF NOT EXISTS revoked_at timestamptz,
  ADD COLUMN IF NOT EXISTS revoked_by text;

ALTER TABLE nexus_authorization_role_assignments
  DROP CONSTRAINT IF EXISTS nexus_authorization_role_assignments_revoked_by_check;

ALTER TABLE nexus_authorization_role_assignments
  ADD CONSTRAINT nexus_authorization_role_assignments_revoked_by_check
  CHECK (revoked_at IS NULL OR (revoked_by IS NOT NULL AND length(trim(revoked_by)) > 0));

ALTER TABLE nexus_authorization_assignment_events
  DROP CONSTRAINT IF EXISTS nexus_authorization_assignment_events_event_type_check;

ALTER TABLE nexus_authorization_assignment_events
  ADD CONSTRAINT nexus_authorization_assignment_events_event_type_check
  CHECK (event_type IN ('assigned', 'unassigned'));
