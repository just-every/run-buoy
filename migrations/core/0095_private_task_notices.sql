-- Delegated work stays silent on creation and subsequent staff handovers.
DROP TRIGGER buoy_task_assignment_notice;
DROP TRIGGER buoy_task_reassignment_notice;
CREATE TRIGGER buoy_task_assignment_notice AFTER INSERT ON buoy_tasks WHEN NEW.owner_id IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM buoy_proposals WHERE id=NEW.proposal_id AND json_extract(payload,'$.delegatedTask')=1) BEGIN
 INSERT OR IGNORE INTO buoy_inbox(id,person_id,account_id,type,source,title,body,created_at)
 VALUES(lower(hex(randomblob(16))),NEW.owner_id,NEW.account_id,'assignment','task:'||NEW.id||':'||NEW.owner_id,NEW.title,'A task was assigned to you.',strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
CREATE TRIGGER buoy_task_reassignment_notice AFTER UPDATE OF owner_id ON buoy_tasks WHEN NEW.owner_id IS NOT OLD.owner_id AND NEW.completed_at IS NULL
 AND NOT EXISTS (SELECT 1 FROM buoy_proposals WHERE id=NEW.proposal_id AND json_extract(payload,'$.delegatedTask')=1) BEGIN
 INSERT OR IGNORE INTO buoy_inbox(id,person_id,account_id,type,source,title,body,created_at)
 VALUES(lower(hex(randomblob(16))),NEW.owner_id,NEW.account_id,'assignment','reassignment:'||NEW.id||':'||lower(hex(randomblob(16))),NEW.title,'An open task was reassigned to you.',strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
