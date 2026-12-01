-- An onboarding invitation identifies the customer contact before sign-in.
-- Keep the portal-only restriction if the contact is erased.
ALTER TABLE buoy_portal_recipients ADD COLUMN onboarding_person_id TEXT
 REFERENCES buoy_customer_people(id) ON DELETE SET NULL;
CREATE INDEX buoy_portal_recipients_onboarding_person ON buoy_portal_recipients(onboarding_person_id)
 WHERE onboarding_person_id IS NOT NULL;
