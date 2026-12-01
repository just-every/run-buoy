-- Local execution authority is excluded from installation archives. A restored
-- journey, or a journey whose publisher lost authority, needs explicit renewal.
CREATE TABLE buoy_inapp_journey_authority (
 campaign_id TEXT PRIMARY KEY REFERENCES buoy_inapp_journeys(campaign_id) ON DELETE CASCADE,
 operator_id TEXT NOT NULL REFERENCES oa_operators(id) ON DELETE CASCADE,
 operator_version INTEGER NOT NULL
);

CREATE VIEW buoy_inapp_authorized_journeys AS
 SELECT a.campaign_id FROM buoy_inapp_journey_authority a
 JOIN oa_operators o ON o.id=a.operator_id AND o.version=a.operator_version
 WHERE o.status='active' AND o.role IN ('owner','admin');

-- A retired mapping cannot revive a run if the person is later mapped again.
-- Keep the run if another exact user mapping still covers the same person.
CREATE TRIGGER buoy_inapp_journey_mapping_update AFTER UPDATE OF account_id,person_id ON buoy_usage_mappings
WHEN OLD.user_id IS NOT NULL AND OLD.person_id IS NOT NULL
 AND (NEW.account_id IS NOT OLD.account_id OR NEW.person_id IS NOT OLD.person_id)
BEGIN
 UPDATE buoy_inapp_journey_runs SET exited_at=NEW.reviewed_at,exit_reason='Product identity mapping removed'
 WHERE account_id=OLD.account_id AND person_id=OLD.person_id AND exited_at IS NULL AND task_at IS NULL
 AND campaign_id IN (SELECT id FROM buoy_inapp_campaigns WHERE source_id=OLD.source_id)
 AND NOT EXISTS(SELECT 1 FROM buoy_usage_mappings m WHERE m.source_id=OLD.source_id
  AND m.account_id=OLD.account_id AND m.person_id=OLD.person_id AND m.user_id IS NOT NULL);
END;

CREATE TRIGGER buoy_inapp_journey_mapping_delete AFTER DELETE ON buoy_usage_mappings
WHEN OLD.user_id IS NOT NULL AND OLD.person_id IS NOT NULL
BEGIN
 UPDATE buoy_inapp_journey_runs SET exited_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),exit_reason='Product identity mapping removed'
 WHERE account_id=OLD.account_id AND person_id=OLD.person_id AND exited_at IS NULL AND task_at IS NULL
 AND campaign_id IN (SELECT id FROM buoy_inapp_campaigns WHERE source_id=OLD.source_id)
 AND NOT EXISTS(SELECT 1 FROM buoy_usage_mappings m WHERE m.source_id=OLD.source_id
  AND m.account_id=OLD.account_id AND m.person_id=OLD.person_id AND m.user_id IS NOT NULL);
END;
