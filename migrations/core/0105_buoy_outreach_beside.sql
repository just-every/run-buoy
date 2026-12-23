-- When a migration that adds joined_id to buoy_outreach is already applied, drop this file.

-- A renewal can have two messages to the customer. renewal_id stays the one message that holds the renewal's place.
-- An earlier message beside it keeps its answer link and names the renewal in joined_id. Every row, answer and
-- opt-out stays. A Worker from before this migration still sends one message for a renewal that has none, takes
-- answers to the message in place, and does not know the one beside it.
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
