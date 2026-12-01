CREATE TABLE buoy_verified_risks (
 id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES buoy_accounts(id) ON DELETE CASCADE,
 plan_id TEXT NOT NULL,
 plan_name TEXT NOT NULL,
 source_id TEXT NOT NULL,
 source_name TEXT NOT NULL,
 source_reference TEXT NOT NULL,
 event_name TEXT NOT NULL,
 recovery_target INTEGER NOT NULL CHECK(recovery_target BETWEEN 1 AND 10000),
 support TEXT NOT NULL CHECK(json_valid(support)),
 proposal_ids TEXT NOT NULL CHECK(json_valid(proposal_ids) AND json_array_length(proposal_ids)=3),
 opened_at TEXT NOT NULL,
 approved_at TEXT,
 closed_at TEXT,
 recovery TEXT CHECK(recovery IS NULL OR json_valid(recovery)),
 confirmation_id TEXT,
 CHECK((closed_at IS NULL AND recovery IS NULL AND confirmation_id IS NULL) OR
       (closed_at IS NOT NULL AND approved_at IS NOT NULL AND recovery IS NOT NULL AND confirmation_id IS NOT NULL))
);
CREATE UNIQUE INDEX buoy_one_open_verified_risk ON buoy_verified_risks(account_id) WHERE closed_at IS NULL;
CREATE INDEX buoy_verified_risks_history ON buoy_verified_risks(account_id,opened_at,id);

CREATE INDEX buoy_risk_feature_usage ON buoy_usage_events(source_id,event,observed_at);

-- A risk has one approval for all three tasks. Ordinary proposals retain their
-- usual individual notice.
DROP TRIGGER buoy_approval_notice;
CREATE TRIGGER buoy_approval_notice AFTER INSERT ON buoy_proposals
WHEN json_extract(NEW.payload,'$.riskId') IS NULL BEGIN
 INSERT OR IGNORE INTO buoy_inbox(id,person_id,account_id,type,source,title,body,created_at)
 SELECT lower(hex(randomblob(16))),o.id,NEW.account_id,'approval','proposal:'||NEW.id,'Review '||NEW.kind||' proposal','A prepared proposal awaits owner or administrator approval.',NEW.prepared_at
 FROM oa_operators o WHERE o.status='active' AND o.role IN ('owner','admin');
END;
