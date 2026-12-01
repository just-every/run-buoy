-- Receipt order must survive archive restore, which preserves declared keys.
ALTER TABLE buoy_billing_webhook_events ADD COLUMN identity_sequence INTEGER;
ALTER TABLE buoy_billing_webhook_events ADD COLUMN identity_connection_version INTEGER;
CREATE INDEX buoy_billing_identity_order
 ON buoy_billing_webhook_events(connection_id,customer_id,identity_sequence DESC)
 WHERE identity_sequence IS NOT NULL;
