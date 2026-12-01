CREATE TABLE buoy_survey_invitations (
 id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES buoy_accounts(id) ON DELETE CASCADE,
 person_id TEXT NOT NULL REFERENCES buoy_customer_people(id) ON DELETE CASCADE,
 recipient_hash TEXT NOT NULL,
 survey_name TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('captured','opted-out','cooldown')),
 attempted_at INTEGER NOT NULL
);
CREATE INDEX buoy_survey_invitations_account ON buoy_survey_invitations(account_id, attempted_at DESC, id);
CREATE INDEX buoy_survey_cooldown_person ON buoy_survey_invitations(person_id, attempted_at) WHERE status='captured';
CREATE INDEX buoy_survey_cooldown_recipient ON buoy_survey_invitations(recipient_hash, attempted_at) WHERE status='captured';

CREATE TABLE buoy_survey_unsubscribe_links (
 token_hash TEXT PRIMARY KEY,
 invitation_id TEXT NOT NULL UNIQUE REFERENCES buoy_survey_invitations(id) ON DELETE CASCADE
);

-- Mailbox opt-outs survive account changes and duplicate contact records.
-- Contact opt-outs also apply if staff later enter a different address.
CREATE TABLE buoy_survey_opt_outs (
 recipient_key TEXT PRIMARY KEY,
 person_id TEXT REFERENCES buoy_customer_people(id) ON DELETE CASCADE,
 opted_out_at INTEGER NOT NULL
);
CREATE INDEX buoy_survey_opt_outs_person ON buoy_survey_opt_outs(person_id);

-- Account or contact erasure also removes the local message and its link.
CREATE TRIGGER buoy_survey_erased_invitation AFTER DELETE ON buoy_survey_invitations BEGIN
 DELETE FROM rer_mail_development_outbox WHERE id=OLD.id;
END;
