-- ACCOUNT-006: installation-wide definitions and account-owned records.
CREATE TABLE buoy_custom_objects (
 id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE,
 fields TEXT NOT NULL CHECK(json_type(fields)='array')
);

CREATE TABLE buoy_custom_object_records (
 id TEXT PRIMARY KEY, object_id TEXT NOT NULL REFERENCES buoy_custom_objects(id),
 account_id TEXT NOT NULL REFERENCES buoy_accounts(id) ON DELETE CASCADE,
 external_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>=1),
 document TEXT NOT NULL CHECK(json_type(document)='object'),
 UNIQUE(object_id, external_id)
);
CREATE INDEX buoy_custom_object_records_account ON buoy_custom_object_records(account_id, object_id, external_id);

CREATE TABLE buoy_custom_object_history (
 record_id TEXT NOT NULL REFERENCES buoy_custom_object_records(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL, changes TEXT NOT NULL CHECK(json_type(changes)='array'),
 actor TEXT NOT NULL, source TEXT NOT NULL, recorded_at TEXT NOT NULL,
 PRIMARY KEY(record_id, revision)
);
