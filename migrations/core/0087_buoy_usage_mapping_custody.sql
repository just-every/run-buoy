-- An explicit unlink preserves observations pending review. A parent erasure
-- removes the matching observations, while delivered receipts follow the delivery.
DROP TRIGGER buoy_usage_mapping_erasure;
CREATE TRIGGER buoy_usage_mapping_erasure BEFORE DELETE ON buoy_usage_mappings
WHEN NOT EXISTS(SELECT 1 FROM buoy_accounts WHERE id=OLD.account_id)
 OR (OLD.person_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM buoy_customer_people WHERE id=OLD.person_id))
 OR NOT EXISTS(SELECT 1 FROM buoy_usage_sources WHERE id=OLD.source_id)
BEGIN
 DELETE FROM buoy_usage_events WHERE source_id=OLD.source_id
  AND user_id IS OLD.user_id AND group_id IS OLD.group_id
  AND NOT EXISTS(
   SELECT 1 FROM buoy_inapp_receipts r WHERE r.event_id=buoy_usage_events.id AND r.delivery_id IS NOT NULL
  );
END;
