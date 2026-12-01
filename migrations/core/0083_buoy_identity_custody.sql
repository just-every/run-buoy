-- Receipt order must survive archive restore, which preserves declared keys.
ALTER TABLE buoy_billing_webhook_events ADD COLUMN identity_sequence INTEGER;
ALTER TABLE buoy_billing_webhook_events ADD COLUMN identity_connection_version INTEGER;
CREATE INDEX buoy_billing_identity_order
 ON buoy_billing_webhook_events(connection_id,customer_id,identity_sequence DESC)
 WHERE identity_sequence IS NOT NULL;

-- Unlinking a reviewed group keeps its observations pending. Erasure still
-- removes that account's retained observations unless another link owns them.
CREATE TRIGGER buoy_usage_unlinked_account_erasure BEFORE DELETE ON buoy_accounts BEGIN
 DELETE FROM buoy_usage_events AS e WHERE e.user_id IS NULL AND e.group_id IS NOT NULL
  AND EXISTS(SELECT 1 FROM buoy_trust_proposals p WHERE p.account_id=OLD.id AND p.kind='mapping' AND p.status='approved'
   AND json_extract(p.evidence,'$.evidence.preview.sourceId')=e.source_id
   AND json_extract(p.evidence,'$.evidence.preview.groupId')=e.group_id
   AND json_type(p.evidence,'$.evidence.preview.userId')='null'
   AND e.received_at<=json_extract(p.evidence,'$.evidence.undo.at'))
  AND NOT EXISTS(SELECT 1 FROM buoy_usage_mappings m WHERE m.source_id=e.source_id AND m.user_id IS NULL AND m.group_id=e.group_id);
END;
