CREATE TABLE buoy_inapp_journeys (
 campaign_id TEXT PRIMARY KEY REFERENCES buoy_inapp_campaigns(id) ON DELETE CASCADE,
 name TEXT NOT NULL,
 feature_name TEXT NOT NULL,
 feature_events TEXT NOT NULL CHECK(json_valid(feature_events)),
 wait_seconds INTEGER NOT NULL CHECK(wait_seconds BETWEEN 1 AND 31536000),
 task_title TEXT NOT NULL
);

CREATE TABLE buoy_inapp_journey_runs (
 id TEXT PRIMARY KEY,
 campaign_id TEXT NOT NULL REFERENCES buoy_inapp_journeys(campaign_id) ON DELETE CASCADE,
 account_id TEXT NOT NULL REFERENCES buoy_accounts(id) ON DELETE CASCADE,
 person_id TEXT NOT NULL REFERENCES buoy_customer_people(id) ON DELETE CASCADE,
 entry_id TEXT NOT NULL REFERENCES buoy_segment_entries(id) ON DELETE CASCADE,
 enrolled_at TEXT NOT NULL,
 due_at TEXT NOT NULL,
 branch_at TEXT,
 adopted INTEGER CHECK(adopted IN (0,1)),
 task_at TEXT,
 exited_at TEXT,
 exit_reason TEXT,
 UNIQUE(campaign_id,account_id,person_id)
);
CREATE INDEX buoy_inapp_journey_runs_due ON buoy_inapp_journey_runs(due_at,id) WHERE exited_at IS NULL AND branch_at IS NULL;
CREATE INDEX buoy_inapp_journey_runs_account ON buoy_inapp_journey_runs(account_id) WHERE exited_at IS NULL;
CREATE INDEX buoy_inapp_journey_runs_entry ON buoy_inapp_journey_runs(entry_id) WHERE exited_at IS NULL;
CREATE INDEX buoy_inapp_journey_runs_person ON buoy_inapp_journey_runs(person_id);

-- Persist exits in the same transaction as segment and lifecycle changes so
-- re-entry or a quick lifecycle reversal cannot revive an old run.
CREATE TRIGGER buoy_inapp_journey_segment_exit AFTER UPDATE OF exited_at ON buoy_segment_entries
WHEN OLD.exited_at IS NULL AND NEW.exited_at IS NOT NULL BEGIN
 UPDATE buoy_inapp_journey_runs SET exited_at=NEW.exited_at,exit_reason='Account left the segment'
 WHERE entry_id=NEW.id AND exited_at IS NULL AND task_at IS NULL;
END;
CREATE TRIGGER buoy_inapp_journey_lifecycle_exit AFTER UPDATE OF stage ON buoy_classifications
WHEN NEW.stage IS NOT OLD.stage BEGIN
 UPDATE buoy_inapp_journey_runs SET exited_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),exit_reason='Account lifecycle changed'
 WHERE account_id=NEW.account_id AND exited_at IS NULL AND task_at IS NULL;
END;
CREATE TRIGGER buoy_inapp_journey_lifecycle_insert AFTER INSERT ON buoy_classifications
WHEN NEW.stage IS NOT NULL BEGIN
 UPDATE buoy_inapp_journey_runs SET exited_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),exit_reason='Account lifecycle changed'
 WHERE account_id=NEW.account_id AND exited_at IS NULL AND task_at IS NULL;
END;
CREATE TRIGGER buoy_inapp_journey_membership_exit AFTER DELETE ON buoy_customer_memberships BEGIN
 UPDATE buoy_inapp_journey_runs SET exited_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),exit_reason='Customer left the account'
 WHERE account_id=OLD.account_id AND person_id=OLD.person_id AND exited_at IS NULL AND task_at IS NULL;
END;
