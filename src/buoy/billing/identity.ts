import type {Bindings} from '../../auth.server'
import {accountAudit} from '../audit-records'
import {guard,id,insist,now,stmt,type Actor} from '../core'
import {credential} from './storage'
import {stripeCustomer} from './stripe'

export interface StripeClaim {
 connectionId:string; sourceName:string; customerId:string; eventId:string; receivedAt:string
 claimedAccountId:string|null; currentAccountId:string|null; bindingRevision:string|null; connectionVersion:number
}

const reviewQueue=`WITH receipts AS (
 SELECT e.*,row_number() OVER(PARTITION BY e.connection_id,e.customer_id ORDER BY
  (e.event_type IN ('customer.created','customer.updated','customer.deleted')) DESC,e.identity_sequence DESC) AS ordinal
 FROM buoy_billing_webhook_events e JOIN buoy_connections c ON c.id=e.connection_id AND c.version=e.identity_connection_version
 WHERE e.customer_id IS NOT NULL AND (e.event_type IN ('customer.created','customer.updated','customer.deleted') OR e.status='ignored')
)
SELECT e.connection_id AS connectionId,c.name AS sourceName,e.customer_id AS customerId,e.event_id AS eventId,
 e.received_at AS receivedAt,e.claimed_account_id AS claimedAccountId,b.account_id AS currentAccountId,b.revision AS bindingRevision,
 c.version AS connectionVersion
 FROM receipts e JOIN buoy_connections c ON c.id=e.connection_id
 LEFT JOIN buoy_billing_bindings b ON b.connection_id=e.connection_id AND b.customer_id=e.customer_id
 WHERE e.ordinal=1 AND e.event_type<>'customer.deleted' AND c.disconnected_at IS NULL AND (b.id IS NULL OR e.claimed_account_id<>b.account_id)`

export async function stripeIdentityQueue(db:D1Database){
 return (await db.prepare(reviewQueue+' ORDER BY receivedAt DESC,connectionId,customerId').all<StripeClaim>()).results
}
export function stripeClaim(db:D1Database,connectionId:string,customerId:string){
 return stmt(db,reviewQueue+' AND e.connection_id=? AND e.customer_id=?',connectionId,customerId).first<StripeClaim>()
}

export async function prepareStripeReview(db:D1Database,claim:StripeClaim,accountId:string){
 const account=await stmt(db,"SELECT revision FROM buoy_accounts WHERE id=?",accountId).first<{revision:string}>()
 insist(account,'Choose an existing account.',404)
 insist(!await stmt(db,'SELECT 1 FROM buoy_billing_bindings WHERE account_id=?',accountId).first(),
  'The selected account already has a Stripe binding.',409)
 return {claim,accountRevision:account.revision}
}

export interface StripeReview {claim:StripeClaim;accountRevision:string}
interface PreviousStripeReview {reviewedBy:string;reviewedAt:string}
export interface StripeApplied {revision:string;bindingId:string;previousSnapshotId:string|null;previousReview?:PreviousStripeReview}

function refresh(db:D1Database,actor:Actor,accountId:string,relatedAccountId:string|null,connectionId:string,action:string){
 return [
  stmt(db,'UPDATE buoy_billing_settings SET version=version+1,cursor=NULL,lease_until=0 WHERE connection_id=?',connectionId),
  stmt(db,'UPDATE buoy_accounts SET revision=lower(hex(randomblob(16))) WHERE id IN (?,?)',accountId,relatedAccountId),
  ...accountAudit(db,actor,accountId,action),
  ...(relatedAccountId?accountAudit(db,actor,relatedAccountId,action):[])
 ]
}

export async function approveStripeReview(env:Bindings,actor:Actor,accountId:string,review:StripeReview){
 const db=env.DB,{claim,accountRevision}=review,{connectionId,customerId,currentAccountId,bindingRevision}=claim
 const connection=await credential(env,connectionId)
 insist(connection.version===claim.connectionVersion,'Stripe source changed. Review a receipt from the current connection.',409)
 const current=await stripeClaim(db,connectionId,customerId)
 insist(current?.eventId===claim.eventId&&current.bindingRevision===bindingRevision&&current.claimedAccountId===claim.claimedAccountId,
  'Stripe evidence changed. Reload the review queue.',409)
 await stripeCustomer(connection.secret,customerId)
 const previous=await stmt(db,`SELECT b.id,b.reviewed_by AS reviewedBy,b.reviewed_at AS reviewedAt,c.snapshot_id AS snapshotId FROM buoy_billing_bindings b
  LEFT JOIN buoy_billing_current c ON c.account_id=b.account_id WHERE b.connection_id=? AND b.customer_id=?`,
  connectionId,customerId).first<PreviousStripeReview&{id:string;snapshotId:string|null}>()
 const applied:StripeApplied={bindingId:previous?.id??id(),previousSnapshotId:previous?.snapshotId??null,revision:id(),
  ...(previous?{previousReview:{reviewedBy:previous.reviewedBy,reviewedAt:previous.reviewedAt}}:{})}
 const writes=[
  guard(db,`EXISTS(SELECT 1 FROM (${reviewQueue}) WHERE connectionId=? AND customerId=? AND eventId=?
   AND claimedAccountId IS ? AND bindingRevision IS ? AND connectionVersion=?)`,connectionId,customerId,claim.eventId,claim.claimedAccountId,bindingRevision,claim.connectionVersion),
  guard(db,'EXISTS(SELECT 1 FROM buoy_connections c JOIN buoy_connection_credentials k ON k.connection_id=c.id WHERE c.id=? AND c.version=? AND c.disconnected_at IS NULL)',connectionId,connection.version),
  guard(db,'EXISTS(SELECT 1 FROM buoy_accounts WHERE id=? AND revision=?) AND NOT EXISTS(SELECT 1 FROM buoy_billing_bindings WHERE account_id=?)',accountId,accountRevision,accountId),
  guard(db,'(SELECT snapshot_id FROM buoy_billing_current WHERE account_id=?) IS ?',currentAccountId,applied.previousSnapshotId),
  stmt(db,'DELETE FROM buoy_billing_current WHERE account_id=?',currentAccountId),
  previous
   ?stmt(db,'UPDATE buoy_billing_bindings SET account_id=?,revision=?,reviewed_by=?,reviewed_at=? WHERE id=?',accountId,applied.revision,actor.id,now(),applied.bindingId)
   :stmt(db,'INSERT INTO buoy_billing_bindings(id,connection_id,customer_id,account_id,revision,reviewed_by,reviewed_at) VALUES(?,?,?,?,?,?,?)',applied.bindingId,connectionId,customerId,accountId,applied.revision,actor.id,now()),
  ...refresh(db,actor,accountId,currentAccountId,connectionId,'billing.identity-reviewed')
 ]
 return {applied,writes}
}

export function undoStripeReview(db:D1Database,actor:Actor,accountId:string,review:StripeReview,applied:StripeApplied){
 const {connectionId,currentAccountId,connectionVersion}=review.claim
 return [
  guard(db,'EXISTS(SELECT 1 FROM buoy_billing_bindings WHERE id=? AND revision=?)',applied.bindingId,applied.revision),
  guard(db,'NOT EXISTS(SELECT 1 FROM buoy_billing_bindings WHERE account_id=?)',currentAccountId),
  ...(currentAccountId&&connectionVersion!==undefined?[guard(db,'EXISTS(SELECT 1 FROM buoy_connections WHERE id=? AND version=?)',connectionId,connectionVersion)]:[]),
  stmt(db,'DELETE FROM buoy_billing_current WHERE account_id=?',accountId),
  currentAccountId
   ?stmt(db,'UPDATE buoy_billing_bindings SET account_id=?,revision=?,reviewed_by=?,reviewed_at=? WHERE id=?',
    currentAccountId,id(),applied.previousReview?.reviewedBy??actor.id,applied.previousReview?.reviewedAt??now(),applied.bindingId)
   :stmt(db,'DELETE FROM buoy_billing_bindings WHERE id=?',applied.bindingId),
  ...(applied.previousSnapshotId?[stmt(db,'INSERT INTO buoy_billing_current(account_id,snapshot_id) VALUES(?,?)',currentAccountId,applied.previousSnapshotId)]:[]),
  ...refresh(db,actor,accountId,currentAccountId,connectionId,'billing.identity-undone')
 ]
}
