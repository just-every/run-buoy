-- Only signed publication creates this receipt. No existing definition or
-- grant acquires one. Retain version history independently of account access.
CREATE TABLE buoy_private_publications (
 version_id TEXT PRIMARY KEY REFERENCES buoy_playbook_versions(id),
 account_id TEXT REFERENCES buoy_accounts(id) ON DELETE SET NULL,
 business TEXT NOT NULL,
 agent_id TEXT NOT NULL,
 client_id TEXT NOT NULL,
 consent TEXT NOT NULL,
 sponsor_id TEXT NOT NULL,
 sponsor_version INTEGER NOT NULL,
 handovers INTEGER NOT NULL,
 entry_id TEXT NOT NULL,
 operation TEXT NOT NULL UNIQUE
);
CREATE INDEX buoy_private_publications_account ON buoy_private_publications(account_id);

CREATE TRIGGER buoy_private_publication_erasure BEFORE DELETE ON buoy_accounts BEGIN
 UPDATE buoy_playbooks SET enabled=0,document=json_set(document,'$.enabled',json('false'))
 WHERE revision IN (SELECT version_id FROM buoy_private_publications WHERE account_id=OLD.id);
 UPDATE agent_door_approvals SET saved=json_remove(saved,'$.args','$.summary.items','$.summary.target'),
  result=json_remove(result,'$.result'),version=version+1,state=iif(state='pending','expired',state)
 WHERE json_extract(saved,'$.tool')='buoy.playbook.publish_private' AND json_extract(saved,'$.args.accountId')=OLD.id;
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items','$.summary.target')
 WHERE json_extract(saved,'$.tool')='buoy.playbook.publish_private' AND json_extract(saved,'$.summary.target.id')=OLD.id;
END;

CREATE TRIGGER buoy_private_late_approval AFTER INSERT ON agent_door_approvals
WHEN json_extract(NEW.saved,'$.tool')='buoy.playbook.publish_private'
 AND NOT EXISTS(SELECT 1 FROM buoy_accounts WHERE id=json_extract(NEW.saved,'$.args.accountId'))
BEGIN
 UPDATE agent_door_approvals SET state='expired',version=version+1,
  saved=json_remove(saved,'$.args','$.summary.items','$.summary.target') WHERE id=NEW.id;
END;

CREATE TRIGGER buoy_private_late_review AFTER INSERT ON agent_door_reviews
WHEN json_extract(NEW.saved,'$.tool')='buoy.playbook.publish_private'
 AND NOT EXISTS(SELECT 1 FROM buoy_accounts WHERE id=json_extract(NEW.saved,'$.summary.target.id'))
BEGIN
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items','$.summary.target') WHERE id=NEW.id;
END;
