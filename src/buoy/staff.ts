/** Customers sign in to the portal with an operator row of their own. Work, internal notes and notices go to colleagues only. */
export const COLLEAGUE='NOT EXISTS(SELECT 1 FROM buoy_portal_recipients r WHERE r.operator_id=oa_operators.id OR r.email=oa_operators.email)'
/** Whether this person works here now. */
export const ACTIVE_COLLEAGUE=`EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active' AND ${COLLEAGUE})`
/** A person's status where an owner is chosen. A customer named earlier can hand work over, never take it on. */
export const STAFF_STATUS=`CASE WHEN ${COLLEAGUE} THEN status ELSE 'customer' END`
