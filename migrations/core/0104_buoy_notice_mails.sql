-- Last days to give notice, named to a person by mail. The row and what it names are
-- stored before the mail leaves, so a restart or a second run never sends it again.
-- Additive: no other table changes, and an earlier version ignores both tables.
CREATE TABLE buoy_notice_mails (
 id TEXT PRIMARY KEY, person_id TEXT NOT NULL,
 -- 'week:<Monday>' for the weekly mail, 'day:<date>' for one that could not wait for the next.
 period TEXT NOT NULL, on_date TEXT NOT NULL, created_at TEXT NOT NULL,
 email TEXT NOT NULL CHECK(email IN ('sending','accepted','uncertain','failed','development')),
 UNIQUE(person_id,period)
);
CREATE TABLE buoy_notice_told (
 mail_id TEXT NOT NULL REFERENCES buoy_notice_mails(id) ON DELETE CASCADE,
 account_id TEXT NOT NULL REFERENCES buoy_accounts(id) ON DELETE CASCADE,
 notice_day TEXT NOT NULL,
 PRIMARY KEY(mail_id,account_id,notice_day)
);
CREATE INDEX buoy_notice_told_account ON buoy_notice_told(account_id,notice_day);
