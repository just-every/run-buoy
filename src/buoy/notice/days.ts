import {stmt} from '../core'
import {isCurrency,typedAmount} from '../currencies'
import {NOTICE_AHEAD} from '../door/notice-signals'
import type {Account} from '../health'
import type {MoveInRecord} from '../migrate/carried'
import {openTerms} from '../renewals/open-terms'
import {noticesTold,type Told} from './told'

export interface NoticeDay {
 accountId:string;name:string;renewalId:string|null
 /** The last day either side can still act, and how many days are left. Negative once it has gone by. */
 day:string;left:number;endsOn:string
 /** The terms end on another day than the account says, so its notice period is only assumed for them. */
 assumed:boolean
 /** The yearly amount. `confirmed` is false for one that only the sheet a customer was moved in with states. */
 yearly:{minor:number;currency:string;confirmed:boolean}|null
 /** What a subscription bills that may be this agreement or a second one. It is in no sum. */
 inDoubt:{subscriptionId:string;currency:string;yearlyMinor:number}[]
 autoRenew:boolean|null
 offer:{decision:string;sentOn:string|null}|null
 ownerId:string|null;namedFor:string|null
 told:Told[]
}
/** The sheet's column is a yearly amount. Other products' own records do not say what period theirs is for. */
function sheetYearly({source,contract}:Pick<MoveInRecord,'source'|'contract'>){
 const currency=contract?.currency
 if(source!=='csv'||!contract?.amount||!currency||!isCurrency(currency))return null
 const minor=typedAmount(contract.amount,currency)
 return minor===undefined?null:{minor,currency,confirmed:false}
}
/** The last notice days still without an answer: those of the next two weeks, and those that went by while the terms still run. */
export async function noticeDays(db:D1Database,today:string):Promise<NoticeDay[]>{
 const [accounts,decisions]=await db.batch<Record<string,string>>([
  db.prepare(`SELECT a.document,o.owner_id AS ownerId FROM buoy_accounts a LEFT JOIN buoy_account_owners o ON o.account_id=a.id ORDER BY a.id`),
  db.prepare(`SELECT d.account_id AS accountId,d.renewal_date AS renewalDate,COALESCE(o.outcome,d.outcome) AS outcome,d.recorded_by AS recordedBy,d.recorded_at AS recordedAt
   FROM buoy_decisions d LEFT JOIN buoy_decision_outcomes o ON o.decision_id=d.id ORDER BY d.recorded_at DESC,d.id`),
 ])
 const book=accounts.results.map(row=>({...JSON.parse(row.document) as Account,ownerId:row.ownerId??null}))
 const [{rows},told]=await Promise.all([openTerms(db,book,decisions.results,today),noticesTold(db)])
 return listNoticeDays(rows,told,(_,left,endsOn)=>left<NOTICE_AHEAD&&(left>=0||endsOn>=today))
}
type Terms=Awaited<ReturnType<typeof openTerms<Account&{ownerId:unknown}>>>['rows']
/** What is ahead comes first, the nearest day leading. Then what went by, the latest first. */
export function listNoticeDays(rows:Terms,told:Awaited<ReturnType<typeof noticesTold>>,wanted:(day:string,left:number,endsOn:string)=>boolean):NoticeDay[]{
 return rows.flatMap(({account,term,dueOn,answered,currency,arrMinor,notice,questions})=>{
  const {day,left}=notice
  if(answered||day===null||left===null||dueOn===null||!wanted(day,left,dueOn))return []
  return [{accountId:account.id,name:account.name,renewalId:term?.id??null,day,left,endsOn:dueOn,assumed:notice.assumed,
   yearly:term?.apart==='question'?null:arrMinor!==null&&currency?{minor:arrMinor,currency,confirmed:true}:account.moveIn?sheetYearly(account.moveIn):null,
   inDoubt:questions.map(({subscriptionId,billed})=>({subscriptionId,currency:billed.currency,yearlyMinor:billed.arrMinor})),
   autoRenew:term?.autoRenew??null,offer:term?.offer?{decision:term.offer.decision,sentOn:term.offer.sent?.sentOn??null}:null,
   ownerId:account.ownerId===null?null:String(account.ownerId),namedFor:account.moveIn?.owner?.name??null,told:told(account.id,day)}]
 }).sort((a,b)=>Number(a.left<0)-Number(b.left<0)||(a.left<0?b.left-a.left:a.left-b.left)||a.name.localeCompare(b.name)||a.accountId.localeCompare(b.accountId))
}

export interface Colleague {id:string;name:string;email:string;role:string;status:string;portal:number;coverId:string|null}
/** Everybody who can be named for a customer, with who covers for them today. */
export const colleagues=async(db:D1Database,today:string)=>new Map((await stmt(db,`SELECT o.id,o.display_name AS name,o.email,o.role,o.status,
 EXISTS(SELECT 1 FROM buoy_portal_recipients r WHERE r.operator_id=o.id OR r.email=o.email) AS portal,
 (SELECT w.cover_id FROM buoy_away w WHERE w.person_id=o.id AND w.starts_on<=? AND w.ends_on>=?) AS coverId
 FROM oa_operators o ORDER BY o.created_at,o.id`,today,today).all<Colleague>()).results.map(person=>[person.id,person]))
