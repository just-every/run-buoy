-- The owner's lasting yes to one kind of customer send. The table, index and trigger are the agent door's own
-- schema/standing-approvals.sql. Nothing else names this file's number, so it can be renumbered.
-- A row changes once, when it is taken back.
CREATE TABLE IF NOT EXISTS agent_door_standing_approvals (
  id TEXT PRIMARY KEY NOT NULL,
  business TEXT NOT NULL,
  installation TEXT NOT NULL,
  owner TEXT NOT NULL,
  native_owner TEXT NOT NULL,
  surface TEXT NOT NULL,
  rule TEXT NOT NULL,
  classes TEXT NOT NULL CHECK(json_valid(classes)),
  granted_at TEXT NOT NULL,
  granted_by_approval TEXT NOT NULL,
  revoked_at TEXT,
  revoked_by TEXT
) WITHOUT ROWID;
CREATE UNIQUE INDEX IF NOT EXISTS agent_door_standing_active
  ON agent_door_standing_approvals(business, installation, surface) WHERE revoked_at IS NULL;
CREATE TRIGGER IF NOT EXISTS agent_door_standing_revoke_only
  BEFORE UPDATE ON agent_door_standing_approvals
  WHEN OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL OR NEW.revoked_by IS NULL
    OR NEW.id IS NOT OLD.id OR NEW.business IS NOT OLD.business OR NEW.installation IS NOT OLD.installation
    OR NEW.owner IS NOT OLD.owner OR NEW.native_owner IS NOT OLD.native_owner OR NEW.surface IS NOT OLD.surface
    OR NEW.rule IS NOT OLD.rule OR NEW.classes IS NOT OLD.classes OR NEW.granted_at IS NOT OLD.granted_at
    OR NEW.granted_by_approval IS NOT OLD.granted_by_approval
  BEGIN SELECT RAISE(ABORT,'standing_approval_immutable'); END;

-- The agent door now forgets a call's arguments once it is decided. Two uses of them move with this migration.
-- First: who approved recorded terms or a recorded outcome. Keep what identifies that record beside the approval.
CREATE TRIGGER buoy_approved_record AFTER UPDATE OF state ON agent_door_approvals
WHEN NEW.state='executed' AND OLD.state<>'executed'
 AND json_extract(OLD.saved,'$.tool') IN ('buoy.renewal.record','buoy.account.contract') AND json_type(OLD.saved,'$.args.accountId')='text'
BEGIN
 UPDATE agent_door_approvals SET saved=json_set(saved,'$.recorded',json_object('accountId',json_extract(OLD.saved,'$.args.accountId'),
  'proposalId',json_extract(OLD.saved,'$.args.proposalId'),'contract',iif(json_type(OLD.saved,'$.args.contract')='object',
   json_object('contractStart',json_extract(OLD.saved,'$.args.contract.contractStart'),'contractEnd',json_extract(OLD.saved,'$.args.contract.contractEnd'),
    'source',json_object('reference',json_extract(OLD.saved,'$.args.contract.source.reference'))),NULL))) WHERE id=NEW.id;
END;
UPDATE agent_door_approvals SET saved=json_set(saved,'$.recorded',json_object('accountId',json_extract(saved,'$.args.accountId'),
 'proposalId',json_extract(saved,'$.args.proposalId'),'contract',iif(json_type(saved,'$.args.contract')='object',
  json_object('contractStart',json_extract(saved,'$.args.contract.contractStart'),'contractEnd',json_extract(saved,'$.args.contract.contractEnd'),
   'source',json_object('reference',json_extract(saved,'$.args.contract.source.reference'))),NULL)))
 WHERE state='executed' AND json_extract(saved,'$.tool') IN ('buoy.renewal.record','buoy.account.contract') AND json_type(saved,'$.args.accountId')='text';

-- Second: the rules that take a customer's details out of requests when the contact or account is erased. They
-- find a decided request by the record its summary still names. A message request also carries its words, address
-- and customer in fields of their own.
DROP TRIGGER IF EXISTS buoy_play_contact_previews;
CREATE TRIGGER buoy_play_contact_previews BEFORE DELETE ON buoy_customer_people BEGIN
 UPDATE agent_door_approvals SET saved=json_remove(saved,'$.summary.items','$.summary.text','$.summary.recipients','$.summary.target.name'),
  result=json_remove(result,'$.result'),version=version+1,
  state=iif(state='pending','expired',state)
 WHERE json_extract(saved,'$.tool') IN ('buoy.playbook.send','buoy.playbook.progress')
 AND json_extract(saved,'$.summary.nativeTarget.id') IN (SELECT run_id FROM buoy_delegated_plays WHERE contact_id=OLD.id);
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items','$.summary.text','$.summary.recipients','$.summary.target.name')
 WHERE json_extract(saved,'$.tool')='buoy.playbook.send'
 AND json_extract(saved,'$.summary.nativeTarget.id') IN (SELECT run_id FROM buoy_delegated_plays WHERE contact_id=OLD.id);
END;
DROP TRIGGER IF EXISTS buoy_play_account_previews;
CREATE TRIGGER buoy_play_account_previews BEFORE DELETE ON buoy_accounts BEGIN
 UPDATE agent_door_approvals SET saved=json_remove(saved,'$.args.accountId','$.summary.items','$.summary.text','$.summary.recipients','$.summary.target','$.summary.arguments'),
  result=json_remove(result,'$.result'),version=version+1,
  state=iif(state='pending','expired',state)
 WHERE json_extract(saved,'$.tool') IN ('buoy.playbook.list','buoy.playbook.progress','buoy.playbook.enroll',
  'buoy.playbook.advance','buoy.playbook.send','buoy.playbook.stop')
 AND (json_extract(saved,'$.args.accountId')=OLD.id OR json_extract(saved,'$.summary.target.id')=OLD.id OR json_extract(saved,'$.summary.nativeTarget.id')=OLD.id
  OR json_extract(saved,'$.summary.nativeTarget.id') IN (SELECT id FROM buoy_playbook_runs WHERE account_id=OLD.id));
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items','$.summary.text','$.summary.recipients','$.summary.target','$.summary.arguments')
 WHERE json_extract(saved,'$.tool') IN ('buoy.playbook.list','buoy.playbook.progress','buoy.playbook.enroll',
  'buoy.playbook.advance','buoy.playbook.send','buoy.playbook.stop')
 AND (json_extract(saved,'$.summary.target.id')=OLD.id OR json_extract(saved,'$.summary.arguments.accountId')=OLD.id);
END;
DROP TRIGGER IF EXISTS buoy_play_late_review;
CREATE TRIGGER buoy_play_late_review AFTER INSERT ON agent_door_reviews
WHEN json_extract(NEW.saved,'$.tool')='buoy.playbook.send'
 AND NOT EXISTS(SELECT 1 FROM buoy_delegated_plays
  WHERE run_id=json_extract(NEW.saved,'$.summary.nativeTarget.id') AND contact_id IS NOT NULL)
BEGIN
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items','$.summary.text','$.summary.recipients','$.summary.target')
 WHERE id=NEW.id;
END;
DROP TRIGGER IF EXISTS buoy_play_late_approval;
CREATE TRIGGER buoy_play_late_approval AFTER INSERT ON agent_door_approvals
WHEN json_extract(NEW.saved,'$.tool')='buoy.playbook.send'
 AND NOT EXISTS(SELECT 1 FROM buoy_delegated_plays
  WHERE run_id=json_extract(NEW.saved,'$.args.runId') AND contact_id IS NOT NULL)
BEGIN
 UPDATE agent_door_approvals SET state='expired',version=version+1,
  saved=json_remove(saved,'$.summary.items','$.summary.text','$.summary.recipients','$.summary.target','$.args.accountId')
 WHERE id=NEW.id;
END;
DROP TRIGGER IF EXISTS buoy_private_publication_erasure;
CREATE TRIGGER buoy_private_publication_erasure BEFORE DELETE ON buoy_accounts BEGIN
 UPDATE buoy_playbooks SET enabled=0,document=json_set(document,'$.enabled',json('false'))
 WHERE revision IN (SELECT version_id FROM buoy_private_publications WHERE account_id=OLD.id);
 UPDATE agent_door_approvals SET saved=json_remove(saved,'$.args','$.summary.items','$.summary.target'),
  result=json_remove(result,'$.result'),version=version+1,state=iif(state='pending','expired',state)
 WHERE json_extract(saved,'$.tool')='buoy.playbook.publish_private' AND json_extract(saved,'$.summary.nativeTarget.id')=OLD.id;
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items','$.summary.target')
 WHERE json_extract(saved,'$.tool')='buoy.playbook.publish_private' AND json_extract(saved,'$.summary.target.id')=OLD.id;
END;
DROP TRIGGER IF EXISTS buoy_private_wait_erasure;
CREATE TRIGGER buoy_private_wait_erasure BEFORE DELETE ON buoy_accounts BEGIN
 UPDATE agent_door_approvals SET saved=json_remove(saved,'$.args','$.summary.items','$.summary.target'),
  result=json_remove(result,'$.result'),version=version+1,state=iif(state='pending','expired',state)
 WHERE json_extract(saved,'$.tool')='buoy.playbook.publish_private_waits' AND json_extract(saved,'$.summary.nativeTarget.id')=OLD.id;
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items','$.summary.target')
 WHERE json_extract(saved,'$.tool')='buoy.playbook.publish_private_waits' AND json_extract(saved,'$.summary.target.id')=OLD.id;
END;

-- A renewal send now shows its words, address and customer in fields of their own, and names the contact at the
-- end of its first item: "One renewal check-in (<contact id>)". Remove those copies too when the contact or the
-- account is erased. Requests saved before this name the contact in the fourth item and keep their rule.
DROP TRIGGER IF EXISTS buoy_outreach_contact_previews;
CREATE TRIGGER buoy_outreach_contact_previews BEFORE DELETE ON buoy_customer_people BEGIN
 UPDATE agent_door_approvals SET saved=json_remove(saved,'$.summary.items','$.summary.text','$.summary.recipients','$.summary.target.name'),
  version=version+1,state=iif(state='pending','expired',state)
 WHERE json_extract(saved,'$.tool')='buoy.outreach.send'
 AND (json_extract(saved,'$.summary.items[3]')='Recipient '||OLD.id OR instr(json_extract(saved,'$.summary.items[0]'),'('||OLD.id||')')>0);
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items','$.summary.text','$.summary.recipients','$.summary.target.name')
 WHERE json_extract(saved,'$.tool')='buoy.outreach.send'
 AND (json_extract(saved,'$.summary.items[3]')='Recipient '||OLD.id OR instr(json_extract(saved,'$.summary.items[0]'),'('||OLD.id||')')>0);
END;
DROP TRIGGER IF EXISTS buoy_outreach_account_previews;
CREATE TRIGGER buoy_outreach_account_previews BEFORE DELETE ON buoy_accounts BEGIN
 UPDATE agent_door_approvals SET saved=json_remove(saved,'$.summary.items','$.summary.text','$.summary.recipients','$.summary.target.name'),
  version=version+1,state=iif(state='pending','expired',state)
 WHERE json_extract(saved,'$.tool')='buoy.outreach.send'
 AND coalesce(json_extract(saved,'$.args.renewalId'),json_extract(saved,'$.summary.target.id')) IN (SELECT id FROM buoy_renewals WHERE account_id=OLD.id);
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items','$.summary.text','$.summary.recipients','$.summary.target.name')
 WHERE json_extract(saved,'$.tool')='buoy.outreach.send'
 AND json_extract(saved,'$.summary.target.id') IN (SELECT id FROM buoy_renewals WHERE account_id=OLD.id);
END;
-- A summary built just before the removal must not bring the words back.
DROP TRIGGER IF EXISTS buoy_outreach_late_approval;
CREATE TRIGGER buoy_outreach_late_approval AFTER INSERT ON agent_door_approvals
WHEN json_extract(NEW.saved,'$.tool')='buoy.outreach.send'
 AND (json_extract(NEW.saved,'$.summary.items[3]') LIKE 'Recipient %'
  AND substr(json_extract(NEW.saved,'$.summary.items[3]'),11) NOT IN (SELECT id FROM buoy_customer_people)
 OR json_extract(NEW.saved,'$.summary.items[0]') LIKE '%(%)'
  AND NOT EXISTS(SELECT 1 FROM buoy_customer_people WHERE instr(json_extract(NEW.saved,'$.summary.items[0]'),'('||id||')')>0))
BEGIN
 UPDATE agent_door_approvals SET state='expired',version=version+1,
  saved=json_remove(saved,'$.summary.items','$.summary.text','$.summary.recipients','$.summary.target.name') WHERE id=NEW.id;
END;
DROP TRIGGER IF EXISTS buoy_outreach_late_review;
CREATE TRIGGER buoy_outreach_late_review AFTER INSERT ON agent_door_reviews
WHEN json_extract(NEW.saved,'$.tool')='buoy.outreach.send'
 AND (json_extract(NEW.saved,'$.summary.items[3]') LIKE 'Recipient %'
  AND substr(json_extract(NEW.saved,'$.summary.items[3]'),11) NOT IN (SELECT id FROM buoy_customer_people)
 OR json_extract(NEW.saved,'$.summary.items[0]') LIKE '%(%)'
  AND NOT EXISTS(SELECT 1 FROM buoy_customer_people WHERE instr(json_extract(NEW.saved,'$.summary.items[0]'),'('||id||')')>0))
BEGIN
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items','$.summary.text','$.summary.recipients','$.summary.target.name') WHERE id=NEW.id;
END;
