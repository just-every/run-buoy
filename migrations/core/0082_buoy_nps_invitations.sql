-- Extend response provenance without rewriting an applied migration or changing
-- the immutable history already used by scorecards, timelines and privacy holds.
CREATE TABLE buoy_survey_responses_next (
 id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES buoy_accounts(id) ON DELETE CASCADE,
 person_id TEXT NOT NULL REFERENCES buoy_customer_people(id) ON DELETE CASCADE,
 survey_name TEXT NOT NULL CHECK(length(trim(survey_name))>0),
 kind TEXT NOT NULL CHECK(kind IN ('nps','csat')),
 value INTEGER NOT NULL CHECK(typeof(value)='integer' AND ((kind='nps' AND value BETWEEN 0 AND 10) OR (kind='csat' AND value BETWEEN 1 AND 5))),
 observed_at TEXT NOT NULL,
 reference TEXT NOT NULL CHECK(length(trim(reference))>0),
 source_response_id TEXT NOT NULL CHECK(length(trim(source_response_id))>0),
 source_kind TEXT NOT NULL DEFAULT 'staff-recorded' CHECK(source_kind='staff-recorded' OR (source_kind='local-invitation' AND kind='nps')),
 account_revision TEXT NOT NULL, result_revision TEXT NOT NULL,
 recorded_by TEXT NOT NULL, recorded_at TEXT NOT NULL,
 UNIQUE(account_id,person_id,kind,survey_name,source_response_id)
);
INSERT INTO buoy_survey_responses_next SELECT * FROM buoy_survey_responses;
DROP TABLE buoy_survey_responses;
ALTER TABLE buoy_survey_responses_next RENAME TO buoy_survey_responses;
CREATE INDEX buoy_survey_responses_account ON buoy_survey_responses(account_id,kind,observed_at,id);
CREATE INDEX buoy_survey_responses_person ON buoy_survey_responses(person_id,observed_at,id);
CREATE TRIGGER buoy_survey_response_immutable_update BEFORE UPDATE ON buoy_survey_responses BEGIN
 SELECT RAISE(ABORT,'Survey responses are immutable');
END;
-- Deletion is allowed only as part of account or respondent erasure. Membership
-- removal retains history; the calculation excludes that former member.
CREATE TRIGGER buoy_survey_response_immutable_delete BEFORE DELETE ON buoy_survey_responses
 WHEN EXISTS(SELECT 1 FROM buoy_accounts WHERE id=OLD.account_id)
 AND EXISTS(SELECT 1 FROM buoy_customer_people WHERE id=OLD.person_id) BEGIN
 SELECT RAISE(ABORT,'Survey responses are immutable');
END;

CREATE TRIGGER buoy_survey_responses_privacy_insert AFTER INSERT ON buoy_survey_responses
BEGIN
 INSERT INTO buoy_privacy_hold_versions(person_id,record_kind,record_key,captured_at,document)
 SELECT h.person_id,'buoy_survey_responses',json_array(NEW."id"),strftime('%Y-%m-%dT%H:%M:%fZ','now'),json_object('id',NEW."id",'account_id',NEW."account_id",'person_id',NEW."person_id",'survey_name',NEW."survey_name",'kind',NEW."kind",'value',NEW."value",'observed_at',NEW."observed_at",'reference',NEW."reference",'source_response_id',NEW."source_response_id",'source_kind',NEW."source_kind",'account_revision',NEW."account_revision",'result_revision',NEW."result_revision",'recorded_by',NEW."recorded_by",'recorded_at',NEW."recorded_at")
 FROM buoy_privacy_holds h WHERE NEW.person_id=h.person_id
 AND NOT EXISTS(SELECT 1 FROM buoy_privacy_hold_versions v WHERE v.person_id=h.person_id AND v.record_kind='buoy_survey_responses' AND v.record_key=json_array(NEW."id") AND v.document=json_object('id',NEW."id",'account_id',NEW."account_id",'person_id',NEW."person_id",'survey_name',NEW."survey_name",'kind',NEW."kind",'value',NEW."value",'observed_at',NEW."observed_at",'reference',NEW."reference",'source_response_id',NEW."source_response_id",'source_kind',NEW."source_kind",'account_revision',NEW."account_revision",'result_revision',NEW."result_revision",'recorded_by',NEW."recorded_by",'recorded_at',NEW."recorded_at"));
END;
CREATE TRIGGER buoy_survey_responses_privacy_delete BEFORE DELETE ON buoy_survey_responses
BEGIN
 INSERT INTO buoy_privacy_hold_versions(person_id,record_kind,record_key,captured_at,document)
 SELECT h.person_id,'buoy_survey_responses',json_array(OLD."id"),strftime('%Y-%m-%dT%H:%M:%fZ','now'),json_object('id',OLD."id",'account_id',OLD."account_id",'person_id',OLD."person_id",'survey_name',OLD."survey_name",'kind',OLD."kind",'value',OLD."value",'observed_at',OLD."observed_at",'reference',OLD."reference",'source_response_id',OLD."source_response_id",'source_kind',OLD."source_kind",'account_revision',OLD."account_revision",'result_revision',OLD."result_revision",'recorded_by',OLD."recorded_by",'recorded_at',OLD."recorded_at")
 FROM buoy_privacy_holds h WHERE OLD.person_id=h.person_id
 AND NOT EXISTS(SELECT 1 FROM buoy_privacy_hold_versions v WHERE v.person_id=h.person_id AND v.record_kind='buoy_survey_responses' AND v.record_key=json_array(OLD."id") AND v.document=json_object('id',OLD."id",'account_id',OLD."account_id",'person_id',OLD."person_id",'survey_name',OLD."survey_name",'kind',OLD."kind",'value',OLD."value",'observed_at',OLD."observed_at",'reference',OLD."reference",'source_response_id',OLD."source_response_id",'source_kind',OLD."source_kind",'account_revision',OLD."account_revision",'result_revision',OLD."result_revision",'recorded_by',OLD."recorded_by",'recorded_at',OLD."recorded_at"));
END;

-- Keep the contact-wide send history if the originating account is deleted.
CREATE TABLE buoy_nps_invitations (
 id TEXT PRIMARY KEY,
 account_id TEXT REFERENCES buoy_accounts(id) ON DELETE SET NULL,
 person_id TEXT NOT NULL REFERENCES buoy_customer_people(id) ON DELETE CASCADE,
 playbook_id TEXT NOT NULL REFERENCES buoy_playbooks(id),
 token_hash TEXT NOT NULL UNIQUE,
 sent_at INTEGER NOT NULL
);
CREATE INDEX buoy_nps_invitations_contact ON buoy_nps_invitations(person_id,sent_at);
CREATE INDEX buoy_nps_invitations_account ON buoy_nps_invitations(account_id,sent_at);

-- Mail may contain a recipient address and a live form link.
CREATE TRIGGER buoy_nps_outbox_account_removed AFTER UPDATE OF account_id ON buoy_nps_invitations
 WHEN NEW.account_id IS NULL BEGIN
 DELETE FROM rer_mail_development_outbox WHERE id=OLD.id;
END;
CREATE TRIGGER buoy_nps_outbox_contact_removed AFTER DELETE ON buoy_nps_invitations BEGIN
 DELETE FROM rer_mail_development_outbox WHERE id=OLD.id;
END;
