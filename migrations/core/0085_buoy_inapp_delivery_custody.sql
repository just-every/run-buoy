-- A delivery owns its receipt observations even if its product identity was
-- subsequently reassigned. Retire those events with the delivered record.
CREATE TRIGGER buoy_inapp_delivery_erasure BEFORE DELETE ON buoy_inapp_deliveries BEGIN
 DELETE FROM buoy_usage_events WHERE id IN (
  SELECT event_id FROM buoy_inapp_receipts WHERE delivery_id=OLD.id
 );
END;

DROP TRIGGER buoy_usage_account_erasure;
CREATE TRIGGER buoy_usage_account_erasure BEFORE DELETE ON buoy_accounts BEGIN
 DELETE FROM buoy_usage_events WHERE EXISTS(
  SELECT 1 FROM buoy_usage_mappings m WHERE m.source_id=buoy_usage_events.source_id
   AND m.user_id IS buoy_usage_events.user_id AND m.group_id IS buoy_usage_events.group_id AND m.account_id=OLD.id
 ) AND NOT EXISTS(
  SELECT 1 FROM buoy_inapp_receipts r WHERE r.event_id=buoy_usage_events.id AND r.delivery_id IS NOT NULL
 );
END;

DROP TRIGGER buoy_usage_mapping_erasure;
CREATE TRIGGER buoy_usage_mapping_erasure BEFORE DELETE ON buoy_usage_mappings BEGIN
 DELETE FROM buoy_usage_events WHERE source_id=OLD.source_id
  AND user_id IS OLD.user_id AND group_id IS OLD.group_id
  AND NOT EXISTS(
   SELECT 1 FROM buoy_inapp_receipts r WHERE r.event_id=buoy_usage_events.id AND r.delivery_id IS NOT NULL
  );
END;
