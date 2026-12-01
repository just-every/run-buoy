CREATE TABLE buoy_meeting_citations (
 id TEXT PRIMARY KEY,
 meeting_id TEXT NOT NULL REFERENCES buoy_review_meetings(id) ON DELETE CASCADE,
 document TEXT NOT NULL CHECK(json_valid(document)),
 recorded_by TEXT NOT NULL,
 recorded_at TEXT NOT NULL,
 task_id TEXT UNIQUE REFERENCES buoy_tasks(id) ON DELETE CASCADE
);
CREATE INDEX buoy_meeting_citations_meeting ON buoy_meeting_citations(meeting_id);
-- A delayed form replay cannot recreate discarded or erased evidence. The
-- enduring receipt contains only the opaque citation subject and staff actor.
CREATE UNIQUE INDEX buoy_meeting_citation_origin ON buoy_audit(subject)
 WHERE action='meeting.citation-attached';
