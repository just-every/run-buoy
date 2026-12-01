-- Older citations did not record their preparation revision. Keep their
-- evidence and completed tasks, and require a fresh proposal for approval.
ALTER TABLE buoy_meeting_citations ADD COLUMN account_revision TEXT;

-- A citation's evidence is immutable. Approval changes its task link, so
-- capture each version created during a linked person's retention hold.
CREATE VIEW buoy_unrecorded_held_citations AS
 SELECT c.id, h.person_id, json_array(c.id) AS record_key,
  json_object('id',c.id,'meeting_id',c.meeting_id,'document',c.document,
   'recorded_by',c.recorded_by,'recorded_at',c.recorded_at,'task_id',c.task_id,
   'account_revision',c.account_revision) AS image
 FROM buoy_meeting_citations c
 JOIN buoy_review_meetings m ON m.id=c.meeting_id
 JOIN buoy_review_people p ON p.review_id=m.review_id
 JOIN buoy_privacy_holds h ON h.person_id=p.person_id
 WHERE NOT EXISTS (SELECT 1 FROM buoy_privacy_hold_versions v
  WHERE v.person_id=h.person_id AND v.record_kind='buoy_meeting_citations'
   AND v.record_key=json_array(c.id) AND v.document=image);

CREATE TRIGGER buoy_citations_privacy_insert AFTER INSERT ON buoy_meeting_citations
BEGIN
 INSERT INTO buoy_privacy_hold_versions(person_id,record_kind,record_key,captured_at,document)
 SELECT person_id,'buoy_meeting_citations',record_key,strftime('%Y-%m-%dT%H:%M:%fZ','now'),image
 FROM buoy_unrecorded_held_citations WHERE id=NEW.id;
END;
CREATE TRIGGER buoy_citations_privacy_approval AFTER UPDATE OF task_id ON buoy_meeting_citations
BEGIN
 INSERT INTO buoy_privacy_hold_versions(person_id,record_kind,record_key,captured_at,document)
 SELECT person_id,'buoy_meeting_citations',record_key,strftime('%Y-%m-%dT%H:%M:%fZ','now'),image
 FROM buoy_unrecorded_held_citations WHERE id=NEW.id;
END;
