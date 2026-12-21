-- Apply the same erasure and late-write protection to timed private publication.
CREATE TRIGGER buoy_private_wait_erasure BEFORE DELETE ON buoy_accounts BEGIN
 UPDATE agent_door_approvals SET saved=json_remove(saved,'$.args','$.summary.items','$.summary.target'),
  result=json_remove(result,'$.result'),version=version+1,state=iif(state='pending','expired',state)
 WHERE json_extract(saved,'$.tool')='buoy.playbook.publish_private_waits' AND json_extract(saved,'$.args.accountId')=OLD.id;
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items','$.summary.target')
 WHERE json_extract(saved,'$.tool')='buoy.playbook.publish_private_waits' AND json_extract(saved,'$.summary.target.id')=OLD.id;
END;

CREATE TRIGGER buoy_private_wait_late_approval AFTER INSERT ON agent_door_approvals
WHEN json_extract(NEW.saved,'$.tool')='buoy.playbook.publish_private_waits'
 AND NOT EXISTS(SELECT 1 FROM buoy_accounts WHERE id=json_extract(NEW.saved,'$.args.accountId'))
BEGIN
 UPDATE agent_door_approvals SET state='expired',version=version+1,
  saved=json_remove(saved,'$.args','$.summary.items','$.summary.target') WHERE id=NEW.id;
END;

CREATE TRIGGER buoy_private_wait_late_review AFTER INSERT ON agent_door_reviews
WHEN json_extract(NEW.saved,'$.tool')='buoy.playbook.publish_private_waits'
 AND NOT EXISTS(SELECT 1 FROM buoy_accounts WHERE id=json_extract(NEW.saved,'$.summary.target.id'))
BEGIN
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items','$.summary.target') WHERE id=NEW.id;
END;
