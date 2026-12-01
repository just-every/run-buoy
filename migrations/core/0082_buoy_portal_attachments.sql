CREATE TABLE buoy_portal_attachments (
 id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES buoy_accounts(id) ON DELETE CASCADE,
 plan_id TEXT NOT NULL REFERENCES buoy_success_plans(id) ON DELETE CASCADE,
 person_id TEXT NOT NULL REFERENCES buoy_customer_people(id) ON DELETE CASCADE,
 -- Provenance only. Installation archives retain evidence without restoring grants.
 grant_id TEXT NOT NULL,
 filename TEXT NOT NULL CHECK(length(filename) BETWEEN 1 AND 180),
 byte_size INTEGER NOT NULL CHECK(byte_size BETWEEN 1 AND 262144),
 content BLOB NOT NULL CHECK(typeof(content)='blob' AND length(content)=byte_size),
 recorded_at TEXT NOT NULL
);
CREATE INDEX buoy_portal_attachments_account ON buoy_portal_attachments(account_id,plan_id);
CREATE INDEX buoy_portal_attachments_plan ON buoy_portal_attachments(plan_id,grant_id,recorded_at,id);
CREATE INDEX buoy_portal_attachments_person ON buoy_portal_attachments(person_id);
