-- Send history is portable. Reply authority stays in its originating installation.
CREATE TABLE buoy_nps_invitations_next (
 id TEXT PRIMARY KEY,
 account_id TEXT REFERENCES buoy_accounts(id) ON DELETE SET NULL,
 person_id TEXT NOT NULL REFERENCES buoy_customer_people(id) ON DELETE CASCADE,
 playbook_id TEXT NOT NULL REFERENCES buoy_playbooks(id),
 playbook_revision TEXT REFERENCES buoy_playbook_versions(id),
 sent_at INTEGER NOT NULL
);
INSERT INTO buoy_nps_invitations_next(id,account_id,person_id,playbook_id,sent_at)
 SELECT id,account_id,person_id,playbook_id,sent_at FROM buoy_nps_invitations;

CREATE TABLE buoy_nps_reply_keys (
 invitation_id TEXT PRIMARY KEY REFERENCES buoy_nps_invitations_next(id) ON DELETE CASCADE,
 token_hash TEXT NOT NULL UNIQUE,
 issued_by TEXT,
 issuer_version INTEGER
);
-- Older links can still collect a reply. They had no recorded follow-up approval.
INSERT INTO buoy_nps_reply_keys(invitation_id,token_hash)
 SELECT id,token_hash FROM buoy_nps_invitations WHERE account_id IS NOT NULL;

DROP TABLE buoy_nps_invitations;
ALTER TABLE buoy_nps_invitations_next RENAME TO buoy_nps_invitations;
CREATE INDEX buoy_nps_invitations_contact ON buoy_nps_invitations(person_id,sent_at);
CREATE INDEX buoy_nps_invitations_account ON buoy_nps_invitations(account_id,sent_at);

CREATE TRIGGER buoy_nps_outbox_account_removed AFTER UPDATE OF account_id ON buoy_nps_invitations
 WHEN NEW.account_id IS NULL BEGIN
 DELETE FROM rer_mail_development_outbox WHERE id=OLD.id;
 DELETE FROM buoy_nps_reply_keys WHERE invitation_id=OLD.id;
END;
CREATE TRIGGER buoy_nps_outbox_contact_removed AFTER DELETE ON buoy_nps_invitations BEGIN
 DELETE FROM rer_mail_development_outbox WHERE id=OLD.id;
END;
