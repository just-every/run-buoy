CREATE TABLE buoy_champion_departure_dismissals (
 notice_id TEXT PRIMARY KEY REFERENCES buoy_inbox(id) ON DELETE CASCADE,
 reason TEXT NOT NULL,
 until TEXT NOT NULL,
 created_at TEXT NOT NULL
);

UPDATE buoy_inbox SET email='none'
 WHERE type='signal' AND source LIKE 'champion-departure:%' AND email IN ('pending','queued');

CREATE TRIGGER buoy_champion_departure_notice_cleanup AFTER DELETE ON buoy_hierarchy_history
 WHEN json_type(OLD.new_value,'$.championDeparture')='object'
BEGIN
 DELETE FROM buoy_inbox
 WHERE account_id=OLD.account_id AND type='signal' AND source='champion-departure:'||OLD.id;
END;

CREATE TRIGGER buoy_departure_dismissal_privacy_insert AFTER INSERT ON buoy_champion_departure_dismissals
BEGIN
 INSERT INTO buoy_privacy_hold_versions(person_id,record_kind,record_key,captured_at,document)
 SELECT p.person_id,'buoy_champion_departure_dismissals',json_array(NEW.notice_id),NEW.created_at,
        json_object('notice_id',NEW.notice_id,'reason',NEW.reason,'until',NEW.until,'created_at',NEW.created_at)
 FROM buoy_inbox n JOIN buoy_hierarchy_history h ON h.account_id=n.account_id AND n.source='champion-departure:'||h.id
 JOIN buoy_hierarchy_history_people p ON p.history_id=h.id JOIN buoy_privacy_holds hold ON hold.person_id=p.person_id
 WHERE n.id=NEW.notice_id;
END;

CREATE TRIGGER buoy_departure_dismissal_privacy_update AFTER UPDATE ON buoy_champion_departure_dismissals
BEGIN
 INSERT INTO buoy_privacy_hold_versions(person_id,record_kind,record_key,captured_at,document)
 SELECT p.person_id,'buoy_champion_departure_dismissals',json_array(NEW.notice_id),NEW.created_at,
        json_object('notice_id',NEW.notice_id,'reason',NEW.reason,'until',NEW.until,'created_at',NEW.created_at)
 FROM buoy_inbox n JOIN buoy_hierarchy_history h ON h.account_id=n.account_id AND n.source='champion-departure:'||h.id
 JOIN buoy_hierarchy_history_people p ON p.history_id=h.id JOIN buoy_privacy_holds hold ON hold.person_id=p.person_id
 WHERE n.id=NEW.notice_id;
END;
