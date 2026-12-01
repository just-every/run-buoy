CREATE TABLE buoy_customer_meetings (
 id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES buoy_accounts(id) ON DELETE CASCADE,
 contact_id TEXT NOT NULL REFERENCES buoy_customer_people(id) ON DELETE CASCADE,
 title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 160),
 starts_at TEXT NOT NULL,
 logged_at TEXT
);
CREATE INDEX buoy_customer_meetings_account ON buoy_customer_meetings(account_id,starts_at,id);
CREATE INDEX buoy_customer_meetings_contact ON buoy_customer_meetings(contact_id);
CREATE INDEX buoy_customer_meetings_schedule ON buoy_customer_meetings(starts_at,account_id) WHERE logged_at IS NULL;

CREATE TRIGGER buoy_customer_meetings_hold_insert AFTER INSERT ON buoy_customer_meetings
WHEN EXISTS(SELECT 1 FROM buoy_privacy_holds WHERE person_id=NEW.contact_id)
BEGIN
 INSERT INTO buoy_privacy_hold_versions(person_id,record_kind,record_key,captured_at,document)
 SELECT NEW.contact_id,'buoy_customer_meetings',json_array(NEW.id),strftime('%Y-%m-%dT%H:%M:%fZ','now'),snapshot.document
 FROM (SELECT json_object('id',NEW.id,'account_id',NEW.account_id,'contact_id',NEW.contact_id,'title',NEW.title,'starts_at',NEW.starts_at,'logged_at',NEW.logged_at) AS document) snapshot
 WHERE NOT EXISTS(SELECT 1 FROM buoy_privacy_hold_versions v WHERE v.person_id=NEW.contact_id
  AND v.record_kind='buoy_customer_meetings' AND v.record_key=json_array(NEW.id) AND v.document=snapshot.document);
END;

CREATE TRIGGER buoy_customer_meetings_hold_update AFTER UPDATE ON buoy_customer_meetings
WHEN EXISTS(SELECT 1 FROM buoy_privacy_holds WHERE person_id=NEW.contact_id)
BEGIN
 INSERT INTO buoy_privacy_hold_versions(person_id,record_kind,record_key,captured_at,document)
 SELECT NEW.contact_id,'buoy_customer_meetings',json_array(NEW.id),strftime('%Y-%m-%dT%H:%M:%fZ','now'),snapshot.document
 FROM (SELECT json_object('id',NEW.id,'account_id',NEW.account_id,'contact_id',NEW.contact_id,'title',NEW.title,'starts_at',NEW.starts_at,'logged_at',NEW.logged_at) AS document) snapshot
 WHERE NOT EXISTS(SELECT 1 FROM buoy_privacy_hold_versions v WHERE v.person_id=NEW.contact_id
  AND v.record_kind='buoy_customer_meetings' AND v.record_key=json_array(NEW.id) AND v.document=snapshot.document);
END;

CREATE TRIGGER buoy_customer_meetings_hold_delete BEFORE DELETE ON buoy_customer_meetings
WHEN EXISTS(SELECT 1 FROM buoy_privacy_holds WHERE person_id=OLD.contact_id)
BEGIN
 INSERT INTO buoy_privacy_hold_versions(person_id,record_kind,record_key,captured_at,document)
 SELECT OLD.contact_id,'buoy_customer_meetings',json_array(OLD.id),strftime('%Y-%m-%dT%H:%M:%fZ','now'),snapshot.document
 FROM (SELECT json_object('id',OLD.id,'account_id',OLD.account_id,'contact_id',OLD.contact_id,'title',OLD.title,'starts_at',OLD.starts_at,'logged_at',OLD.logged_at) AS document) snapshot
 WHERE NOT EXISTS(SELECT 1 FROM buoy_privacy_hold_versions v WHERE v.person_id=OLD.contact_id
  AND v.record_kind='buoy_customer_meetings' AND v.record_key=json_array(OLD.id) AND v.document=snapshot.document);
END;
