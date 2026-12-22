-- Which route carried a customer message, why it was refused, and which
-- contact it addressed. Existing rows were all receiver handoffs. A later
-- opt-out must reach the same contact on every account.
ALTER TABLE buoy_outreach ADD COLUMN route TEXT NOT NULL DEFAULT 'receiver' CHECK(route IN ('receiver','mail'));
ALTER TABLE buoy_outreach ADD COLUMN reason TEXT;
ALTER TABLE buoy_outreach ADD COLUMN contact_id TEXT REFERENCES buoy_customer_people(id) ON DELETE SET NULL;
ALTER TABLE buoy_delegated_plays ADD COLUMN route TEXT NOT NULL DEFAULT 'receiver' CHECK(route IN ('receiver','mail'));
ALTER TABLE buoy_delegated_plays ADD COLUMN reason TEXT;
