CREATE TABLE buoy_onboarding_projects (
 id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES buoy_accounts(id) ON DELETE CASCADE,
 operation_key TEXT NOT NULL,
 revision TEXT NOT NULL,
 staff_owner_id TEXT NOT NULL,
 customer_owner_id TEXT REFERENCES buoy_customer_people(id) ON DELETE SET NULL,
 document TEXT NOT NULL CHECK(json_valid(document)),
 created_at TEXT NOT NULL,
 UNIQUE(account_id,operation_key)
);

-- Customer access is installation-local and excluded from portable archives.
CREATE TABLE buoy_onboarding_grants (
 id TEXT PRIMARY KEY,
 project_id TEXT NOT NULL REFERENCES buoy_onboarding_projects(id) ON DELETE CASCADE,
 person_id TEXT NOT NULL REFERENCES buoy_customer_people(id) ON DELETE CASCADE,
 operator_id TEXT NOT NULL,
 operator_version INTEGER NOT NULL,
 owner_id TEXT NOT NULL,
 owner_version INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 revoked_at TEXT
);
CREATE UNIQUE INDEX buoy_onboarding_current_grant ON buoy_onboarding_grants(project_id) WHERE revoked_at IS NULL;
CREATE INDEX buoy_onboarding_grants_recipient ON buoy_onboarding_grants(operator_id) WHERE revoked_at IS NULL;

CREATE TRIGGER buoy_onboarding_membership_removed AFTER DELETE ON buoy_customer_memberships BEGIN
 UPDATE buoy_onboarding_grants SET revoked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
 WHERE person_id=OLD.person_id AND revoked_at IS NULL AND project_id IN (
  SELECT id FROM buoy_onboarding_projects WHERE account_id=OLD.account_id
 );
 UPDATE buoy_onboarding_projects SET customer_owner_id=NULL,revision=lower(hex(randomblob(16)))
 WHERE customer_owner_id=OLD.person_id AND account_id=OLD.account_id;
END;
