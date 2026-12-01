-- The hourly grant is installation authority and is excluded from archives.
CREATE TABLE buoy_stale_follow_up (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 value TEXT NOT NULL CHECK(json_valid(value))
);
INSERT INTO buoy_stale_follow_up(singleton,value)
 SELECT 1,value FROM buoy_settings WHERE key='stale-source-follow-up';
DELETE FROM buoy_settings WHERE key='stale-source-follow-up';
