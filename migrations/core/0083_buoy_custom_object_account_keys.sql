-- External IDs identify manual records within an account and object definition.
-- Retain IDs, revisions and history for records written under 0082.
CREATE TABLE buoy_custom_object_records_next (
 id TEXT PRIMARY KEY, object_id TEXT NOT NULL REFERENCES buoy_custom_objects(id),
 account_id TEXT NOT NULL REFERENCES buoy_accounts(id) ON DELETE CASCADE,
 external_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>=1),
 document TEXT NOT NULL CHECK(json_type(document)='object'),
 UNIQUE(account_id, object_id, external_id)
);
CREATE TABLE buoy_custom_object_history_next (
 record_id TEXT NOT NULL REFERENCES buoy_custom_object_records_next(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL, changes TEXT NOT NULL CHECK(json_type(changes)='array'),
 actor TEXT NOT NULL, source TEXT NOT NULL, recorded_at TEXT NOT NULL,
 PRIMARY KEY(record_id, revision)
);

INSERT INTO buoy_custom_object_records_next SELECT * FROM buoy_custom_object_records;
INSERT INTO buoy_custom_object_history_next SELECT * FROM buoy_custom_object_history;
DROP TABLE buoy_custom_object_history;
DROP TABLE buoy_custom_object_records;
ALTER TABLE buoy_custom_object_records_next RENAME TO buoy_custom_object_records;
ALTER TABLE buoy_custom_object_history_next RENAME TO buoy_custom_object_history;
