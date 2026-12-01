-- A plan can outlast the customer grant and change its customer owner.
CREATE VIEW buoy_portal_attachment_hold_dependencies AS
 SELECT DISTINCT p.customer_owner_id AS person_id, p.id AS plan_id, h.subject AS held_subject
 FROM buoy_success_plans p JOIN buoy_portal_attachments a ON a.plan_id=p.id
 JOIN buoy_privacy_holds h ON h.person_id=a.person_id
 WHERE p.customer_owner_id IS NOT NULL AND p.customer_owner_id<>a.person_id;

CREATE TRIGGER buoy_portal_attachment_hold_guard BEFORE DELETE ON buoy_portal_attachments
 WHEN EXISTS(SELECT 1 FROM buoy_privacy_holds WHERE person_id=OLD.person_id)
 BEGIN SELECT RAISE(ABORT,'Attachment belongs to held customer records'); END;
