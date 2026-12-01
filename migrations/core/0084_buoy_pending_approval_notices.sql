-- Only a pending proposal needs a reviewer. A published journey records
-- its task against the existing proposal schema and sends an assignment notice.
DROP TRIGGER buoy_approval_notice;
CREATE TRIGGER buoy_approval_notice AFTER INSERT ON buoy_proposals
WHEN NEW.status='prepared' BEGIN
 INSERT OR IGNORE INTO buoy_inbox(id,person_id,account_id,type,source,title,body,created_at)
 SELECT lower(hex(randomblob(16))),o.id,NEW.account_id,'approval','proposal:'||NEW.id,'Review '||NEW.kind||' proposal','A prepared proposal awaits owner or administrator approval.',NEW.prepared_at
 FROM oa_operators o WHERE o.status='active' AND o.role IN ('owner','admin');
END;
