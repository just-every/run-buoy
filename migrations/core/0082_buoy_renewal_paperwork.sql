ALTER TABLE buoy_renewals ADD COLUMN paperwork TEXT CHECK(json_valid(paperwork));
