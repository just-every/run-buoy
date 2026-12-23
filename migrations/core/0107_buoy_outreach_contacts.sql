-- A renewal message sent before 0101 did not say which contact it went to, so
-- a stop given to it held that one account and not the person elsewhere. The
-- recorded permissions still tell: a message went only to a contact who held
-- the permission for that renewal and template at that moment. Name the contact
-- where exactly one did. Otherwise the message stays without one, as before.
-- A renewal that took in another also has the messages and permissions that
-- named that one.
UPDATE buoy_outreach SET contact_id=(
 SELECT min(h.person_id) FROM buoy_customer_history h
 WHERE h.field_key='renewal_outreach' AND h.recorded_at<=buoy_outreach.requested_at
  AND json_extract(h.new_value,'$') IN (SELECT coalesce(buoy_outreach.renewal_id,buoy_outreach.joined_id)||':'||buoy_outreach.template
   UNION ALL SELECT json_extract(j.old_value,'$.id')||':'||buoy_outreach.template FROM buoy_renewal_history j
    WHERE j.field_key='joined' AND j.record_id=coalesce(buoy_outreach.renewal_id,buoy_outreach.joined_id))
  AND NOT EXISTS(SELECT 1 FROM buoy_customer_history later
   WHERE later.person_id=h.person_id AND later.field_key=h.field_key AND later.recorded_at<=buoy_outreach.requested_at
    AND (later.recorded_at>h.recorded_at OR later.recorded_at=h.recorded_at AND later.rowid>h.rowid))
 HAVING count(DISTINCT h.person_id)=1)
WHERE contact_id IS NULL AND route='receiver';
