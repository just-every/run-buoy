CREATE TABLE buoy_outreach (
 id TEXT PRIMARY KEY,
 renewal_id TEXT NOT NULL UNIQUE REFERENCES buoy_renewals(id) ON DELETE CASCADE,
 renewal_revision TEXT NOT NULL,
 template TEXT NOT NULL CHECK(template IN ('check-in','review')),
 requested_at TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('unconfirmed','accepted','http-error')),
 reply_hash TEXT NOT NULL,
 response TEXT CHECK(response IN ('replied','cancelled','stop')),
 responded_at TEXT
);
CREATE INDEX buoy_outreach_window ON buoy_outreach(template,requested_at);

-- Extend the native credential ledger without changing existing grants.
ALTER TABLE buoy_agent_ledger RENAME TO buoy_agent_ledger_before_outreach;
CREATE TABLE buoy_agent_ledger (
 id TEXT PRIMARY KEY, request_id TEXT NOT NULL, token_id TEXT NOT NULL,
 command TEXT NOT NULL CHECK(command IN ('renewals.list','playbook.prepare','renewal.prepare','experiment.prepare','experiment.report','outreach.send','commands.read','commands.request','other.route')),
 status TEXT NOT NULL CHECK(status IN ('attempt','succeeded','refused')), reason TEXT NOT NULL,
 spent_minor INTEGER NOT NULL DEFAULT 0 CHECK(spent_minor>=0), occurred_at TEXT NOT NULL
);
INSERT INTO buoy_agent_ledger SELECT * FROM buoy_agent_ledger_before_outreach;
DROP TABLE buoy_agent_ledger_before_outreach;
CREATE INDEX buoy_agent_ledger_time ON buoy_agent_ledger(occurred_at DESC,id);
