-- Signed Stripe customer events can suggest an account for review.
ALTER TABLE buoy_billing_webhook_events ADD COLUMN claimed_account_id TEXT REFERENCES buoy_accounts(id) ON DELETE SET NULL;
CREATE INDEX buoy_billing_identity_receipts ON buoy_billing_webhook_events(connection_id,customer_id,received_at,event_id)
 WHERE customer_id IS NOT NULL AND (event_type IN ('customer.created','customer.updated','customer.deleted') OR status='ignored');

-- A reviewed unlink preserves raw events. Cascading erasure still deletes them
-- even if other parent triggers have already changed the available mappings.
DROP TRIGGER buoy_usage_mapping_erasure;
CREATE TRIGGER buoy_usage_mapping_erasure BEFORE DELETE ON buoy_usage_mappings
WHEN NOT EXISTS(SELECT 1 FROM buoy_accounts WHERE id=OLD.account_id)
 OR (OLD.person_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM buoy_customer_people WHERE id=OLD.person_id))
 OR NOT EXISTS(SELECT 1 FROM buoy_usage_sources WHERE id=OLD.source_id)
BEGIN
 DELETE FROM buoy_usage_events WHERE source_id=OLD.source_id
  AND user_id IS OLD.user_id AND group_id IS OLD.group_id;
END;
