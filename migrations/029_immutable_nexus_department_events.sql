CREATE OR REPLACE FUNCTION nexus_prevent_department_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'department events are immutable';
END;
$$;

DROP TRIGGER IF EXISTS nexus_department_events_immutable
  ON nexus_department_events;

CREATE TRIGGER nexus_department_events_immutable
  BEFORE UPDATE OR DELETE ON nexus_department_events
  FOR EACH ROW
  EXECUTE FUNCTION nexus_prevent_department_event_mutation();
