-- Move the untouched default to the readiness window. Keep explicitly saved settings.
UPDATE buoy_renewal_settings
SET document=json_set(document,'$.leadDays',120),revision=lower(hex(randomblob(16)))
WHERE singleton=1 AND revision='initial';
