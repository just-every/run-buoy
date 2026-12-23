-- A request for the second message names who got the first in its third item: "This is the second message ...
-- <name> (<contact id>)". Erasing that person takes the copy away too, and ends a request that still waits.
DROP TRIGGER IF EXISTS buoy_outreach_contact_previews;
CREATE TRIGGER buoy_outreach_contact_previews BEFORE DELETE ON buoy_customer_people BEGIN
 UPDATE agent_door_approvals SET saved=json_remove(saved,'$.summary.items','$.summary.text','$.summary.recipients','$.summary.target.name'),
  version=version+1,state=iif(state='pending','expired',state)
 WHERE json_extract(saved,'$.tool')='buoy.outreach.send'
 AND (json_extract(saved,'$.summary.items[3]')='Recipient '||OLD.id OR instr(json_extract(saved,'$.summary.items[0]'),'('||OLD.id||')')>0
  OR instr(json_extract(saved,'$.summary.items[2]'),'('||OLD.id||')')>0);
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items','$.summary.text','$.summary.recipients','$.summary.target.name')
 WHERE json_extract(saved,'$.tool')='buoy.outreach.send'
 AND (json_extract(saved,'$.summary.items[3]')='Recipient '||OLD.id OR instr(json_extract(saved,'$.summary.items[0]'),'('||OLD.id||')')>0
  OR instr(json_extract(saved,'$.summary.items[2]'),'('||OLD.id||')')>0);
END;
-- A summary built just before the removal must not bring the words back.
DROP TRIGGER IF EXISTS buoy_outreach_late_approval;
CREATE TRIGGER buoy_outreach_late_approval AFTER INSERT ON agent_door_approvals
WHEN json_extract(NEW.saved,'$.tool')='buoy.outreach.send'
 AND (json_extract(NEW.saved,'$.summary.items[3]') LIKE 'Recipient %'
  AND substr(json_extract(NEW.saved,'$.summary.items[3]'),11) NOT IN (SELECT id FROM buoy_customer_people)
 OR json_extract(NEW.saved,'$.summary.items[0]') LIKE '%(%)'
  AND NOT EXISTS(SELECT 1 FROM buoy_customer_people WHERE instr(json_extract(NEW.saved,'$.summary.items[0]'),'('||id||')')>0)
 OR json_extract(NEW.saved,'$.summary.items[2]') LIKE 'This is the second message %'
  AND NOT EXISTS(SELECT 1 FROM buoy_customer_people WHERE instr(json_extract(NEW.saved,'$.summary.items[2]'),'('||id||')')>0))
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
  AND NOT EXISTS(SELECT 1 FROM buoy_customer_people WHERE instr(json_extract(NEW.saved,'$.summary.items[0]'),'('||id||')')>0)
 OR json_extract(NEW.saved,'$.summary.items[2]') LIKE 'This is the second message %'
  AND NOT EXISTS(SELECT 1 FROM buoy_customer_people WHERE instr(json_extract(NEW.saved,'$.summary.items[2]'),'('||id||')')>0))
BEGIN
 UPDATE agent_door_reviews SET saved=json_remove(saved,'$.summary.items','$.summary.text','$.summary.recipients','$.summary.target.name') WHERE id=NEW.id;
END;
