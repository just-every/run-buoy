-- A risk remedy has its own grouped review notice. Approved lifecycle handoffs
-- and the individual risk tasks must not create generic approval notices.
DROP TRIGGER buoy_approval_notice;
CREATE TRIGGER buoy_approval_notice AFTER INSERT ON buoy_proposals
WHEN NEW.status='prepared' AND json_extract(NEW.payload,'$.riskId') IS NULL BEGIN
 INSERT OR IGNORE INTO buoy_inbox(id,person_id,account_id,type,source,title,body,created_at)
 SELECT lower(hex(randomblob(16))),o.id,NEW.account_id,'approval','proposal:'||NEW.id,'Review '||NEW.kind||' proposal','A prepared proposal awaits owner or administrator approval.',NEW.prepared_at
 FROM oa_operators o WHERE o.status='active' AND o.role IN ('owner','admin');
END;
