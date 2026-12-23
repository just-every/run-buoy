import {renewalOwner,type Unowned} from '../renewals/owner'
import {guard,id,now,stmt} from '../core'
import {ownerCapacity} from './targets'

const by='system:move-in'
type Named={accountId:string;movedInAt:string;ownerId:string;capacity:number|null;held:number}

/** A move can name a colleague who signs in here only later. The customers it named for them, and
 * nobody has been given since, then become theirs, with the open renewals that have no owner. */
export async function giveNamedAccounts(db:D1Database){
 const {results}=await db.prepare(`SELECT a.id AS accountId,a.created_at AS movedInAt,o.id AS ownerId,${ownerCapacity} AS capacity,
  (SELECT count(*) FROM buoy_account_owners c WHERE c.owner_id=o.id) AS held
  FROM buoy_accounts a JOIN oa_operators o ON lower(o.email)=lower(json_extract(a.document,'$.moveIn.owner.email')) AND o.status='active'
  WHERE NOT EXISTS(SELECT 1 FROM buoy_account_owners c WHERE c.account_id=a.id) AND NOT EXISTS(SELECT 1 FROM buoy_handovers h WHERE h.account_id=a.id)
   AND NOT EXISTS(SELECT 1 FROM buoy_portal_recipients r WHERE r.operator_id=o.id OR r.email=o.email) ORDER BY a.id`).all<Named>()
 const given=new Map<string,number>(),rows=results.filter(({ownerId,capacity,held})=>{
  const count=given.get(ownerId)??0
  if(capacity!==null&&held+count>=capacity)return false
  given.set(ownerId,count+1)
  return true
 })
 if(!rows.length)return
 const open=(await stmt(db,`SELECT id,account_id AS accountId,document,revision FROM buoy_renewals WHERE account_id IN (SELECT value FROM json_each(?))
  AND json_extract(document,'$.ownerId') IS NULL AND json_extract(document,'$.outcome') IS NULL`,JSON.stringify(rows.map(row=>row.accountId))).all<Unowned&{accountId:string}>()).results
 // One statement for all customers: a colleague can be named for hundreds.
 const all=JSON.stringify(rows.map(({accountId,movedInAt,ownerId})=>({accountId,movedInAt,ownerId,auditId:id()})))
 const row=(name:keyof Named|'auditId')=>`json_extract(j.value,'$.${name}')`
 await db.batch([
  guard(db,`NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS(SELECT 1 FROM oa_operators WHERE id=${row('ownerId')} AND status='active')
   OR EXISTS(SELECT 1 FROM buoy_account_owners WHERE account_id=${row('accountId')}))`,all),
  // The same day as the move itself, so undoing the move still takes this owner off.
  stmt(db,`INSERT INTO buoy_account_owners(account_id,owner_id,assigned_at) SELECT ${row('accountId')},${row('ownerId')},${row('movedInAt')} FROM json_each(?) j`,all),
  stmt(db,`INSERT INTO buoy_audit(id,actor,action,subject,detail,occurred_at) SELECT ${row('auditId')},?,'account.reassigned',s.subject,'',?
   FROM json_each(?) j JOIN buoy_audit_subjects s ON s.account_id=${row('accountId')}`,by,now(),all),
  ...rows.flatMap(({accountId,ownerId})=>renewalOwner(db,open.filter(renewal=>renewal.accountId===accountId),ownerId,by,'The colleague named in the move signed in')),
  stmt(db,'DELETE FROM buoy_assertions')])
}
