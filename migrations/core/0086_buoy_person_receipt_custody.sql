-- Keep unreviewed group variants in native usage custody. Delivered receipts
-- follow the original recipient through the delivery erasure trigger.
DROP TRIGGER buoy_customer_person_custody;
CREATE TRIGGER buoy_customer_person_custody BEFORE DELETE ON buoy_customer_people BEGIN
 DELETE FROM buoy_usage_events WHERE EXISTS (
  SELECT 1 FROM buoy_usage_mappings m WHERE m.person_id=OLD.id
   AND m.source_id=buoy_usage_events.source_id AND m.user_id=buoy_usage_events.user_id
 ) AND NOT EXISTS (
  SELECT 1 FROM buoy_inapp_receipts r WHERE r.event_id=buoy_usage_events.id AND r.delivery_id IS NOT NULL
 );
 UPDATE buoy_audit SET subject=COALESCE((SELECT subject FROM buoy_customer_subjects WHERE person_id=OLD.id),lower(hex(randomblob(16)))),detail=''
 WHERE subject='customer-person:'||OLD.id;
END;
