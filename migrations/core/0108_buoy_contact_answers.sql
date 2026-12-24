-- What a colleague did for a customer who asked to be contacted. The request itself is the customer's answer on the
-- message, so requests from before this file are found too. A request without a row for its own time is still open,
-- so asking again opens it again and every earlier note stays.
CREATE TABLE buoy_contact_answers (
 id TEXT PRIMARY KEY,
 delivery_id TEXT NOT NULL,
 asked_at TEXT NOT NULL,
 account_id TEXT NOT NULL REFERENCES buoy_accounts(id) ON DELETE CASCADE,
 contact_id TEXT REFERENCES buoy_customer_people(id) ON DELETE SET NULL,
 done TEXT NOT NULL,
 answered_by TEXT NOT NULL,
 answered_at TEXT NOT NULL,
 UNIQUE(delivery_id,asked_at)
);
CREATE INDEX buoy_contact_answers_account ON buoy_contact_answers(account_id);
CREATE INDEX buoy_contact_answers_contact ON buoy_contact_answers(contact_id);
-- The words can name the person. Erasing the contact takes them out, here and in the agent door's copies of the same
-- words, and keeps that the request was dealt with. The door names the request at the end of its first item.
CREATE TRIGGER buoy_contact_answer_erasure BEFORE DELETE ON buoy_customer_people BEGIN
 UPDATE buoy_contact_answers SET done='' WHERE contact_id=OLD.id;
 UPDATE agent_door_approvals SET saved=json_set(json_remove(saved,'$.summary.items','$.summary.target.name'),'$.args',json('{}')),
  version=version+1,state=iif(state='pending','expired',state)
 WHERE json_extract(saved,'$.tool')='buoy.outreach.answered'
 AND EXISTS(SELECT 1 FROM (SELECT id FROM buoy_outreach WHERE contact_id=OLD.id UNION SELECT delivery_id FROM buoy_delegated_plays WHERE contact_id=OLD.id) m
  WHERE instr(json_extract(saved,'$.summary.items[0]'),'('||m.id||')')>0);
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items','$.summary.target.name')
 WHERE json_extract(saved,'$.tool')='buoy.outreach.answered'
 AND EXISTS(SELECT 1 FROM (SELECT id FROM buoy_outreach WHERE contact_id=OLD.id UNION SELECT delivery_id FROM buoy_delegated_plays WHERE contact_id=OLD.id) m
  WHERE instr(json_extract(saved,'$.summary.items[0]'),'('||m.id||')')>0);
END;
CREATE TRIGGER buoy_contact_answer_account_erasure BEFORE DELETE ON buoy_accounts BEGIN
 UPDATE agent_door_approvals SET saved=json_set(json_remove(saved,'$.summary.items','$.summary.target.name'),'$.args',json('{}')),
  version=version+1,state=iif(state='pending','expired',state)
 WHERE json_extract(saved,'$.tool')='buoy.outreach.answered' AND json_extract(saved,'$.summary.target.id')=OLD.id;
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items','$.summary.target.name')
 WHERE json_extract(saved,'$.tool')='buoy.outreach.answered' AND json_extract(saved,'$.summary.target.id')=OLD.id;
END;
