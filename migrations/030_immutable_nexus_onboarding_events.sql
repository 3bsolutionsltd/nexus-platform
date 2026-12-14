CREATE OR REPLACE FUNCTION nexus_prevent_onboarding_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'onboarding events are immutable';
END;
$$;

DROP TRIGGER IF EXISTS nexus_onboarding_events_immutable
  ON nexus_onboarding_events;

CREATE TRIGGER nexus_onboarding_events_immutable
  BEFORE UPDATE OR DELETE ON nexus_onboarding_events
  FOR EACH ROW
  EXECUTE FUNCTION nexus_prevent_onboarding_event_mutation();
