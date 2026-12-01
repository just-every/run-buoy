-- Move the untouched default to the readiness window. Keep explicitly saved settings.
-- Archive restore recognizes a fresh destination by replaying its seeded rows.
UPDATE buoy_renewal_settings
SET document=json_set(document,'$.leadDays',120),revision='readiness-default'
WHERE singleton=1 AND revision='initial';
