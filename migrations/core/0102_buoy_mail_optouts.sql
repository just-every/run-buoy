-- An opt-out belongs to the address, not to the row that carried the message.
-- It must outlive a changed address, a removed contact and a removed account,
-- so only a one-way hash of the address is kept. No name or address is stored.
ALTER TABLE buoy_outreach ADD COLUMN address_hash TEXT;
ALTER TABLE buoy_delegated_plays ADD COLUMN address_hash TEXT;
CREATE TABLE buoy_mail_optouts (
 address_hash TEXT NOT NULL,
 contact_id TEXT REFERENCES buoy_customer_people(id) ON DELETE SET NULL,
 reason TEXT NOT NULL,
 recorded_at TEXT NOT NULL,
 UNIQUE(address_hash,contact_id)
);
CREATE INDEX buoy_mail_optouts_contact ON buoy_mail_optouts(contact_id);

-- The customer's own stop and the mail service's two permanent refusals.
CREATE TRIGGER buoy_outreach_optout AFTER UPDATE OF response,reason ON buoy_outreach
WHEN NEW.address_hash IS NOT NULL AND (NEW.response='stop'
 OR (NEW.route='mail' AND NEW.reason IN ('business_mail_recipient_opted_out','business_mail_recipient_did_not_ask'))) BEGIN
 INSERT OR IGNORE INTO buoy_mail_optouts(address_hash,contact_id,reason,recorded_at)
 VALUES(NEW.address_hash,NEW.contact_id,iif(NEW.response='stop','stop',NEW.reason),strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
CREATE TRIGGER buoy_play_optout AFTER UPDATE OF response,reason ON buoy_delegated_plays
WHEN NEW.address_hash IS NOT NULL AND (NEW.response='stop'
 OR (NEW.route='mail' AND NEW.reason IN ('business_mail_recipient_opted_out','business_mail_recipient_did_not_ask'))) BEGIN
 INSERT OR IGNORE INTO buoy_mail_optouts(address_hash,contact_id,reason,recorded_at)
 VALUES(NEW.address_hash,NEW.contact_id,iif(NEW.response='stop','stop',NEW.reason),strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;

-- A renewal approval on the mail route shows the exact words to one contact.
-- The fourth line names the contact. Remove those copies with the contact or the account and end pending work.
CREATE TRIGGER buoy_outreach_contact_previews BEFORE DELETE ON buoy_customer_people BEGIN
 UPDATE agent_door_approvals SET saved=json_remove(saved,'$.summary.items'),version=version+1,
  state=iif(state='pending','expired',state)
 WHERE json_extract(saved,'$.tool')='buoy.outreach.send'
 AND json_extract(saved,'$.summary.items[3]')='Recipient '||OLD.id;
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items')
 WHERE json_extract(saved,'$.tool')='buoy.outreach.send'
 AND json_extract(saved,'$.summary.items[3]')='Recipient '||OLD.id;
END;
CREATE TRIGGER buoy_outreach_account_previews BEFORE DELETE ON buoy_accounts BEGIN
 UPDATE agent_door_approvals SET saved=json_remove(saved,'$.summary.items'),version=version+1,
  state=iif(state='pending','expired',state)
 WHERE json_extract(saved,'$.tool')='buoy.outreach.send'
 AND json_extract(saved,'$.args.renewalId') IN (SELECT id FROM buoy_renewals WHERE account_id=OLD.id);
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items')
 WHERE json_extract(saved,'$.tool')='buoy.outreach.send'
 AND json_extract(saved,'$.summary.target.id') IN (SELECT id FROM buoy_renewals WHERE account_id=OLD.id);
END;
-- A summary built just before the removal must not bring the words back.
CREATE TRIGGER buoy_outreach_late_approval AFTER INSERT ON agent_door_approvals
WHEN json_extract(NEW.saved,'$.tool')='buoy.outreach.send'
 AND json_extract(NEW.saved,'$.summary.items[3]') LIKE 'Recipient %'
 AND substr(json_extract(NEW.saved,'$.summary.items[3]'),11) NOT IN (SELECT id FROM buoy_customer_people)
BEGIN
 UPDATE agent_door_approvals SET state='expired',version=version+1,saved=json_remove(saved,'$.summary.items') WHERE id=NEW.id;
END;
CREATE TRIGGER buoy_outreach_late_review AFTER INSERT ON agent_door_reviews
WHEN json_extract(NEW.saved,'$.tool')='buoy.outreach.send'
 AND json_extract(NEW.saved,'$.summary.items[3]') LIKE 'Recipient %'
 AND substr(json_extract(NEW.saved,'$.summary.items[3]'),11) NOT IN (SELECT id FROM buoy_customer_people)
BEGIN
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items') WHERE id=NEW.id;
END;
