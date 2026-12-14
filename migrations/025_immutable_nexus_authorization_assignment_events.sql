CREATE OR REPLACE FUNCTION nexus_prevent_authorization_assignment_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'authorization assignment events are immutable';
END;
$$;

DROP TRIGGER IF EXISTS nexus_authorization_assignment_events_immutable
  ON nexus_authorization_assignment_events;

CREATE TRIGGER nexus_authorization_assignment_events_immutable
  BEFORE UPDATE OR DELETE ON nexus_authorization_assignment_events
  FOR EACH ROW
  EXECUTE FUNCTION nexus_prevent_authorization_assignment_event_mutation();
