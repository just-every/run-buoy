-- One native run remains under its original Business delegation. No token,
-- customer text or destination is stored. A contact erasure withdraws the
-- reply capability but does not release a claimed step or a suppression.
CREATE TABLE buoy_delegated_plays (
 run_id TEXT PRIMARY KEY REFERENCES buoy_playbook_runs(id) ON DELETE CASCADE,
 business TEXT NOT NULL,
 agent_id TEXT NOT NULL,
 client_id TEXT NOT NULL,
 consent TEXT NOT NULL,
 sponsor_id TEXT NOT NULL,
 sponsor_version INTEGER NOT NULL,
 handovers INTEGER NOT NULL,
 entry_id TEXT NOT NULL,
 contact_id TEXT REFERENCES buoy_customer_people(id) ON DELETE SET NULL,
 contact_revision TEXT,
 delivery_id TEXT UNIQUE,
 requested_at TEXT,
 delivered_at TEXT,
 status TEXT CHECK(status IN ('accepted','http-error','unconfirmed')),
 reply_hash TEXT,
 response TEXT CHECK(response IN ('replied','cancelled','stop')),
 responded_at TEXT
);
CREATE TRIGGER buoy_delegated_contact_erasure AFTER UPDATE OF contact_id ON buoy_delegated_plays
WHEN OLD.contact_id IS NOT NULL AND NEW.contact_id IS NULL BEGIN
 UPDATE buoy_delegated_plays SET contact_revision=NULL,reply_hash=NULL,
  delivered_at=NULL,response=iif(response='stop',response,NULL),responded_at=NULL WHERE run_id=NEW.run_id;
END;

-- Exact draft previews are shown to a person for review. Remove those
-- copies and invalidate pending work while retaining decisions and audit.
CREATE TRIGGER buoy_play_contact_previews BEFORE DELETE ON buoy_customer_people BEGIN
 UPDATE agent_door_approvals SET saved=json_remove(saved,'$.summary.items'),
  result=json_remove(result,'$.result'),version=version+1,
  state=iif(state='pending','expired',state)
 WHERE json_extract(saved,'$.tool') IN ('buoy.playbook.send','buoy.playbook.progress')
 AND json_extract(saved,'$.args.runId') IN (SELECT run_id FROM buoy_delegated_plays WHERE contact_id=OLD.id);
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items')
 WHERE json_extract(saved,'$.tool')='buoy.playbook.send'
 AND json_extract(saved,'$.summary.nativeTarget.id') IN (SELECT run_id FROM buoy_delegated_plays WHERE contact_id=OLD.id);
END;

CREATE TRIGGER buoy_play_account_previews BEFORE DELETE ON buoy_accounts BEGIN
 UPDATE agent_door_approvals SET saved=json_remove(saved,'$.args.accountId','$.summary.items','$.summary.target','$.summary.arguments'),
  result=json_remove(result,'$.result'),version=version+1,
  state=iif(state='pending','expired',state)
 WHERE json_extract(saved,'$.tool') IN ('buoy.playbook.list','buoy.playbook.progress','buoy.playbook.enroll',
  'buoy.playbook.advance','buoy.playbook.send','buoy.playbook.stop') AND json_extract(saved,'$.args.accountId')=OLD.id;
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items','$.summary.target','$.summary.arguments')
 WHERE json_extract(saved,'$.tool') IN ('buoy.playbook.list','buoy.playbook.progress','buoy.playbook.enroll',
  'buoy.playbook.advance','buoy.playbook.send','buoy.playbook.stop')
 AND (json_extract(saved,'$.summary.target.id')=OLD.id OR json_extract(saved,'$.summary.arguments.accountId')=OLD.id);
END;

-- A review is queued after the receiver returns. If erasure won while the
-- request was outstanding, never reintroduce the preview in a late insert.
-- A pending approval can likewise race removal after its summary was built.
CREATE TRIGGER buoy_play_late_review AFTER INSERT ON agent_door_reviews
WHEN json_extract(NEW.saved,'$.tool')='buoy.playbook.send'
 AND NOT EXISTS(SELECT 1 FROM buoy_delegated_plays
  WHERE run_id=json_extract(NEW.saved,'$.summary.nativeTarget.id') AND contact_id IS NOT NULL)
BEGIN
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items','$.summary.target')
 WHERE id=NEW.id;
END;

CREATE TRIGGER buoy_play_late_approval AFTER INSERT ON agent_door_approvals
WHEN json_extract(NEW.saved,'$.tool')='buoy.playbook.send'
 AND NOT EXISTS(SELECT 1 FROM buoy_delegated_plays
  WHERE run_id=json_extract(NEW.saved,'$.args.runId') AND contact_id IS NOT NULL)
BEGIN
 UPDATE agent_door_approvals SET state='expired',version=version+1,
  saved=json_remove(saved,'$.summary.items','$.summary.target','$.args.accountId')
 WHERE id=NEW.id;
END;
