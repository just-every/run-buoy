CREATE TABLE buoy_meetings (
 id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES buoy_accounts(id) ON DELETE CASCADE,
 contact_id TEXT NOT NULL REFERENCES buoy_customer_people(id) ON DELETE CASCADE,
 title TEXT NOT NULL,
 starts_at TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('scheduled','logged')),
 notes TEXT NOT NULL,
 operation_key TEXT NOT NULL,
 request_hash TEXT NOT NULL,
 UNIQUE(account_id,operation_key)
);
CREATE INDEX buoy_meetings_account_time ON buoy_meetings(account_id,starts_at,id);
CREATE INDEX buoy_meetings_today ON buoy_meetings(status,starts_at,account_id);
CREATE INDEX buoy_meetings_contact ON buoy_meetings(contact_id);
