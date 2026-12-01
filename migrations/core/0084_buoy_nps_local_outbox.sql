-- Survey captures have their own retention window and keep the sign-in outbox
-- free for authentication and other development mail.
ALTER TABLE buoy_nps_reply_keys ADD COLUMN message TEXT CHECK(message IS NULL OR json_valid(message));
UPDATE buoy_nps_reply_keys
 SET message=(SELECT o.message FROM rer_mail_development_outbox o WHERE o.id=invitation_id);
DELETE FROM rer_mail_development_outbox WHERE id IN (SELECT id FROM buoy_nps_invitations);
CREATE INDEX buoy_nps_invitations_sent ON buoy_nps_invitations(sent_at);

DROP TRIGGER buoy_nps_outbox_account_removed;
DROP TRIGGER buoy_nps_outbox_contact_removed;
CREATE TRIGGER buoy_nps_reply_account_removed AFTER UPDATE OF account_id ON buoy_nps_invitations
 WHEN NEW.account_id IS NULL BEGIN
 DELETE FROM buoy_nps_reply_keys WHERE invitation_id=OLD.id;
END;
