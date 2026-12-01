CREATE TABLE buoy_health_webhook_subscriptions (
 id TEXT PRIMARY KEY,
 label TEXT NOT NULL,
 endpoint_origin TEXT NOT NULL,
 sealed TEXT,
 owner_id TEXT NOT NULL,
 owner_version INTEGER NOT NULL,
 created_at TEXT NOT NULL,
 revoked_at TEXT
);
CREATE TABLE buoy_health_webhook_accounts (
 subscription_id TEXT NOT NULL REFERENCES buoy_health_webhook_subscriptions(id) ON DELETE CASCADE,
 account_id TEXT NOT NULL REFERENCES buoy_accounts(id) ON DELETE CASCADE,
 PRIMARY KEY(subscription_id,account_id)
);
CREATE INDEX buoy_health_webhook_accounts_scope ON buoy_health_webhook_accounts(account_id);
CREATE TABLE buoy_health_webhook_deliveries (
 id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
 subscription_id TEXT NOT NULL,
 account_id TEXT NOT NULL,
 body TEXT NOT NULL CHECK(json_valid(body)),
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','delivered','failed')),
 attempt_count INTEGER NOT NULL DEFAULT 0,
 next_attempt_at INTEGER NOT NULL DEFAULT 0,
 lease_id TEXT,
 lease_until INTEGER,
 FOREIGN KEY(subscription_id,account_id) REFERENCES buoy_health_webhook_accounts(subscription_id,account_id) ON DELETE CASCADE
);
CREATE INDEX buoy_health_webhook_deliveries_scope ON buoy_health_webhook_deliveries(subscription_id,account_id);
CREATE INDEX buoy_health_webhook_deliveries_due ON buoy_health_webhook_deliveries(state,next_attempt_at);
CREATE TABLE buoy_health_webhook_attempts (
 delivery_id TEXT NOT NULL REFERENCES buoy_health_webhook_deliveries(id) ON DELETE CASCADE,
 number INTEGER NOT NULL,
 started_at INTEGER NOT NULL,
 outcome TEXT NOT NULL CHECK(outcome IN ('sending','delivered','http_error','transport_error','interrupted')),
 http_status INTEGER,
 PRIMARY KEY(delivery_id,number)
);
CREATE INDEX buoy_health_webhook_attempts_recent ON buoy_health_webhook_attempts(started_at DESC,delivery_id,number);

-- Commit the outbox alongside the published result. First results establish a
-- baseline. Refreshes, evidence changes and version changes with equal values
-- cannot create a delivery. Account deletion cascades through the outbox.
CREATE TRIGGER buoy_health_webhook_on_score_change AFTER UPDATE OF document ON buoy_scorecard_results
WHEN json_extract(OLD.document,'$.score') IS NOT json_extract(NEW.document,'$.score')
  OR json_extract(OLD.document,'$.band') IS NOT json_extract(NEW.document,'$.band')
BEGIN
 INSERT INTO buoy_health_webhook_deliveries(subscription_id,account_id,body,next_attempt_at)
 SELECT a.subscription_id,NEW.account_id,json_object(
  'type','health.changed','occurredAt',NEW.calculated_at,'accountId',NEW.account_id,
  'previous',json_object('score',json_extract(OLD.document,'$.score'),'band',json_extract(OLD.document,'$.band')),
  'current',json_object('score',json_extract(NEW.document,'$.score'),'band',json_extract(NEW.document,'$.band'))
 ),unixepoch(NEW.calculated_at)*1000
 FROM buoy_health_webhook_accounts a
 JOIN buoy_health_webhook_subscriptions s ON s.id=a.subscription_id
 JOIN oa_operators o ON o.id=s.owner_id
 WHERE a.account_id=NEW.account_id AND s.revoked_at IS NULL AND s.sealed IS NOT NULL
  AND o.role='owner' AND o.status='active' AND o.version=s.owner_version;
END;
