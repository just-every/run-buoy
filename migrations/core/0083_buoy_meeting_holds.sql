-- A meeting still belongs to a held contact after the account membership
-- changes. Prevent account erasure from cascading through that meeting.
CREATE TRIGGER buoy_meetings_hold_delete BEFORE DELETE ON buoy_meetings
WHEN EXISTS(SELECT 1 FROM buoy_privacy_holds WHERE person_id=OLD.contact_id)
BEGIN
 SELECT RAISE(ABORT,'constraint: Meeting contains held customer records');
END;
