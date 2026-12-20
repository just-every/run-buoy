-- Widen only the owner-selected rate. Preserve every existing grant, expiry,
-- issuer fence and revocation. Minute reservations and the ledger stay in place.
ALTER TABLE buoy_agent_tokens RENAME TO buoy_agent_tokens_before_rate;
CREATE TABLE buoy_agent_tokens (
 id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, label TEXT NOT NULL,
 owner_id TEXT NOT NULL, owner_version INTEGER NOT NULL,
 expires_at INTEGER NOT NULL, revoked_at INTEGER,
 scopes TEXT NOT NULL DEFAULT '["renewals.list","playbook.prepare","renewal.prepare"]' CHECK(json_valid(scopes)),
 data_classes TEXT NOT NULL DEFAULT '["account","billing","support","sentiment"]' CHECK(json_valid(data_classes)),
 requests_per_minute INTEGER NOT NULL DEFAULT 60 CHECK(requests_per_minute BETWEEN 1 AND 9007199254740991),
 budget_minor INTEGER NOT NULL DEFAULT 0 CHECK(budget_minor BETWEEN 0 AND 9007199254740991)
);
INSERT INTO buoy_agent_tokens
 SELECT id,token_hash,label,owner_id,owner_version,expires_at,revoked_at,scopes,data_classes,requests_per_minute,budget_minor
 FROM buoy_agent_tokens_before_rate;
DROP TABLE buoy_agent_tokens_before_rate;
