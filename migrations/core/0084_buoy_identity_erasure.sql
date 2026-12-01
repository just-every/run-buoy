-- Unlinking a reviewed group keeps its observations pending. Erasure still
-- removes that account's retained observations unless another link owns them.
CREATE TRIGGER buoy_usage_unlinked_account_erasure BEFORE DELETE ON buoy_accounts BEGIN
 DELETE FROM buoy_usage_events WHERE user_id IS NULL AND group_id IS NOT NULL
  AND EXISTS(SELECT 1 FROM buoy_trust_proposals p WHERE p.account_id=OLD.id AND p.kind='mapping' AND p.status='approved'
   AND json_extract(p.evidence,'$.evidence.preview.sourceId')=buoy_usage_events.source_id
   AND json_extract(p.evidence,'$.evidence.preview.groupId')=buoy_usage_events.group_id
   AND json_type(p.evidence,'$.evidence.preview.userId')='null'
   AND buoy_usage_events.received_at<=json_extract(p.evidence,'$.evidence.undo.at'))
  AND NOT EXISTS(SELECT 1 FROM buoy_usage_mappings m WHERE m.source_id=buoy_usage_events.source_id AND m.user_id IS NULL AND m.group_id=buoy_usage_events.group_id);
END;

-- A receipt can suggest a third account besides the two actually reviewed.
-- Erase that suggestion and invalidate any decision still waiting for review.
CREATE TRIGGER buoy_billing_claim_account_erasure BEFORE DELETE ON buoy_accounts BEGIN
 DELETE FROM buoy_trust_proposals WHERE status='prepared'
  AND json_extract(evidence,'$.evidence.stripeIdentity.claim.claimedAccountId')=OLD.id;
 UPDATE buoy_trust_proposals SET evidence=json_set(evidence,'$.evidence.stripeIdentity.claim.claimedAccountId',NULL)
  WHERE json_extract(evidence,'$.evidence.stripeIdentity.claim.claimedAccountId')=OLD.id;
END;
