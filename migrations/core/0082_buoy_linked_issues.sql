CREATE TABLE buoy_issues (
 id TEXT PRIMARY KEY,
 url TEXT NOT NULL UNIQUE,
 shipped_on TEXT,
 recorded_at TEXT
);
CREATE TABLE buoy_issue_links (
 id TEXT PRIMARY KEY,
 issue_id TEXT NOT NULL REFERENCES buoy_issues(id) ON DELETE CASCADE,
 account_id TEXT NOT NULL REFERENCES buoy_accounts(id) ON DELETE CASCADE,
 UNIQUE(issue_id, account_id)
);
CREATE INDEX buoy_issue_links_account ON buoy_issue_links(account_id);

CREATE TRIGGER buoy_issue_remove_unlinked AFTER DELETE ON buoy_issue_links
WHEN NOT EXISTS(SELECT 1 FROM buoy_issue_links WHERE issue_id=OLD.issue_id)
BEGIN
 DELETE FROM buoy_issues WHERE id=OLD.issue_id;
END;
