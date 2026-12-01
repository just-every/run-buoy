-- Existing grants continue sharing only their reviewed plan and tasks.
ALTER TABLE buoy_portal_grants ADD COLUMN risk_ids TEXT NOT NULL DEFAULT '[]'
 CHECK(json_valid(risk_ids) AND json_type(risk_ids)='array');
