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
CREATE INDEX buoy_meetings_today ON buoy_meetings(starts_at,account_id);
CREATE INDEX buoy_meetings_contact ON buoy_meetings(contact_id);

-- Existing meetings are included in the hold's baseline. Keep newly recorded
-- and subsequently changed meeting versions until that hold is released.
CREATE TRIGGER buoy_meetings_hold_insert AFTER INSERT ON buoy_meetings
BEGIN
 INSERT INTO buoy_privacy_hold_versions(person_id,record_kind,record_key,captured_at,document)
 SELECT h.person_id,'buoy_meetings',json_array(NEW.id),strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  json_object('id',NEW.id,'account_id',NEW.account_id,'contact_id',NEW.contact_id,'title',NEW.title,
   'starts_at',NEW.starts_at,'status',NEW.status,'notes',NEW.notes)
 FROM buoy_privacy_holds h WHERE h.person_id=NEW.contact_id;
END;
CREATE TRIGGER buoy_meetings_hold_update AFTER UPDATE OF status,title,notes ON buoy_meetings
BEGIN
 INSERT INTO buoy_privacy_hold_versions(person_id,record_kind,record_key,captured_at,document)
 SELECT h.person_id,'buoy_meetings',json_array(NEW.id),strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  json_object('id',NEW.id,'account_id',NEW.account_id,'contact_id',NEW.contact_id,'title',NEW.title,
   'starts_at',NEW.starts_at,'status',NEW.status,'notes',NEW.notes)
 FROM buoy_privacy_holds h WHERE h.person_id=NEW.contact_id;
END;
