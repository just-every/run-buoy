-- Each renewal counts once. To renumber this file, rename it, change its name in CONTRACT.md and regenerate.

-- The answer an owner or administrator gave, once, about a Stripe subscription and the recorded contract of one
-- customer: one agreement, with the sum of the contract or of Stripe, or two agreements.
CREATE TABLE buoy_agreement_answers (
 account_id TEXT NOT NULL REFERENCES buoy_accounts(id) ON DELETE CASCADE,
 subscription_id TEXT NOT NULL,
 answer TEXT NOT NULL CHECK(answer IN ('contract','stripe','two')),
 evidence TEXT NOT NULL,
 answered_by TEXT NOT NULL,
 answered_name TEXT NOT NULL,
 answered_at TEXT NOT NULL,
 PRIMARY KEY(account_id,subscription_id)
);

-- Two renewals that become one can each hold a message to the customer. renewal_id stays the one message that a
-- renewal may send. An earlier message of a joined renewal keeps its answer link and names the renewal in joined_id.
DROP TRIGGER buoy_outreach_optout;
DROP INDEX buoy_outreach_window;
ALTER TABLE buoy_outreach RENAME TO buoy_outreach_before_joins;
CREATE TABLE buoy_outreach (
 id TEXT PRIMARY KEY,
 renewal_id TEXT UNIQUE REFERENCES buoy_renewals(id) ON DELETE CASCADE,
 renewal_revision TEXT NOT NULL,
 template TEXT NOT NULL CHECK(template IN ('check-in','review')),
 requested_at TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('unconfirmed','accepted','http-error')),
 reply_hash TEXT NOT NULL,
 response TEXT CHECK(response IN ('replied','cancelled','stop')),
 responded_at TEXT,
 route TEXT NOT NULL DEFAULT 'receiver' CHECK(route IN ('receiver','mail')),
 reason TEXT,
 contact_id TEXT REFERENCES buoy_customer_people(id) ON DELETE SET NULL,
 address_hash TEXT,
 joined_id TEXT REFERENCES buoy_renewals(id) ON DELETE CASCADE,
 CHECK((renewal_id IS NULL)<>(joined_id IS NULL))
);
INSERT INTO buoy_outreach(id,renewal_id,renewal_revision,template,requested_at,status,reply_hash,response,responded_at,route,reason,contact_id,address_hash)
 SELECT id,renewal_id,renewal_revision,template,requested_at,status,reply_hash,response,responded_at,route,reason,contact_id,address_hash FROM buoy_outreach_before_joins;
DROP TABLE buoy_outreach_before_joins;
CREATE INDEX buoy_outreach_window ON buoy_outreach(template,requested_at);
CREATE INDEX buoy_outreach_joined ON buoy_outreach(joined_id);
CREATE TRIGGER buoy_outreach_optout AFTER UPDATE OF response,reason ON buoy_outreach
WHEN NEW.address_hash IS NOT NULL AND (NEW.response='stop'
 OR (NEW.route='mail' AND NEW.reason IN ('business_mail_recipient_opted_out','business_mail_recipient_did_not_ask'))) BEGIN
 INSERT OR IGNORE INTO buoy_mail_optouts(address_hash,contact_id,reason,recorded_at)
 VALUES(NEW.address_hash,NEW.contact_id,iif(NEW.response='stop','stop',NEW.reason),strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
-- Erasing a customer also clears the message copies that name a renewal which became part of another.
DROP TRIGGER IF EXISTS buoy_outreach_account_previews;
CREATE TRIGGER buoy_outreach_account_previews BEFORE DELETE ON buoy_accounts BEGIN
 UPDATE agent_door_approvals SET saved=json_remove(saved,'$.summary.items','$.summary.text','$.summary.recipients','$.summary.target.name'),
  version=version+1,state=iif(state='pending','expired',state)
 WHERE json_extract(saved,'$.tool')='buoy.outreach.send'
 AND coalesce(json_extract(saved,'$.args.renewalId'),json_extract(saved,'$.summary.target.id')) IN (SELECT id FROM buoy_renewals WHERE account_id=OLD.id
  UNION SELECT json_extract(h.old_value,'$.id') FROM buoy_renewal_history h JOIN buoy_renewals r ON r.id=h.record_id WHERE r.account_id=OLD.id AND h.field_key='joined');
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items','$.summary.text','$.summary.recipients','$.summary.target.name')
 WHERE json_extract(saved,'$.tool')='buoy.outreach.send'
 AND json_extract(saved,'$.summary.target.id') IN (SELECT id FROM buoy_renewals WHERE account_id=OLD.id
  UNION SELECT json_extract(h.old_value,'$.id') FROM buoy_renewal_history h JOIN buoy_renewals r ON r.id=h.record_id WHERE r.account_id=OLD.id AND h.field_key='joined');
END;

-- People who asked the previous product for no surveys. Their ordinary mail is not held, so these are no mail
-- opt-outs. Only a one-way hash of the address, or of the name on one account, is kept.
CREATE TABLE buoy_survey_stops (key TEXT PRIMARY KEY NOT NULL, recorded_at TEXT NOT NULL);
