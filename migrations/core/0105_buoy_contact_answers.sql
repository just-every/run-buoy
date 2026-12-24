-- What a colleague did for a customer who asked to be contacted. The request itself is the customer's answer on the
-- message, so requests from before this file are found too. An answer without a row here is still open.
CREATE TABLE buoy_contact_answers (
 delivery_id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES buoy_accounts(id) ON DELETE CASCADE,
 done TEXT NOT NULL,
 answered_by TEXT NOT NULL,
 answered_at TEXT NOT NULL
);
CREATE INDEX buoy_contact_answers_account ON buoy_contact_answers(account_id);
-- The words can name the person. Erasing the contact takes them out and keeps that the request was dealt with.
CREATE TRIGGER buoy_contact_answer_erasure BEFORE DELETE ON buoy_customer_people BEGIN
 UPDATE buoy_contact_answers SET done='' WHERE delivery_id IN (SELECT id FROM buoy_outreach WHERE contact_id=OLD.id
  UNION SELECT delivery_id FROM buoy_delegated_plays WHERE contact_id=OLD.id);
END;
