-- One native seats opportunity per qualifying adoption alert.
CREATE TABLE buoy_expansions (
 id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES buoy_accounts(id) ON DELETE CASCADE,
 notice_id TEXT NOT NULL UNIQUE REFERENCES buoy_adoption_alert_notices(notice_id) ON DELETE CASCADE,
 owner_id TEXT NOT NULL,
 stage TEXT NOT NULL DEFAULT 'identified' CHECK(stage IN ('identified','qualified','proposal','won','lost')),
 expected_arr_minor INTEGER CHECK(expected_arr_minor BETWEEN 0 AND 9007199254740991),
 currency TEXT NOT NULL,
 revision TEXT NOT NULL,
 created_at TEXT NOT NULL
);
CREATE INDEX buoy_expansions_account ON buoy_expansions(account_id);
