import {stmt} from '../core'
import {isCurrency,typedAmount} from '../currencies'
import {NOTICE_AHEAD} from '../door/notice-signals'
import type {Account} from '../health'
import type {MoveInRecord} from '../migrate/carried'
import {openTerms} from '../renewals/open-terms'
import {COLLEAGUE} from '../staff'
import {noticesTold,type Told} from './told'

/** Terms without a day to give notice are named by their own last day, this many days ahead: time for a new offer and its answer. */
export const ENDS_AHEAD=60
export interface NoticeDay {
 accountId:string;name:string;renewalId:string|null
 /** The last day either side can still act, and how many days are left. Negative once it has gone by. */
 day:string;left:number;endsOn:string
 /** No notice period is recorded and nobody confirmed that the terms renew themselves, so `day` is their own last day. */
 justEnds:boolean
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
/** The last notice days still without an answer: those of the next two weeks, and those that went by while the terms still run.
 * With them the terms that just end within ENDS_AHEAD days, which no notice day would ever name. */
export async function noticeDays(db:D1Database,today:string,at:Date):Promise<NoticeDay[]>{
 const [accounts,decisions]=await db.batch<Record<string,string>>([
  db.prepare(`SELECT a.document,o.owner_id AS ownerId FROM buoy_accounts a LEFT JOIN buoy_account_owners o ON o.account_id=a.id ORDER BY a.id`),
  db.prepare(`SELECT d.account_id AS accountId,d.renewal_date AS renewalDate,COALESCE(o.outcome,d.outcome) AS outcome,d.recorded_by AS recordedBy,d.recorded_at AS recordedAt
   FROM buoy_decisions d JOIN buoy_proposals p ON p.id=d.proposal_id LEFT JOIN buoy_decision_outcomes o ON o.decision_id=d.id
   WHERE json_extract(p.payload,'$.renewalId') IS NULL ORDER BY d.recorded_at DESC,d.id`),
 ])
 const book=accounts.results.map(row=>({...JSON.parse(row.document) as Account,ownerId:row.ownerId??null}))
 // Use the local day for deadlines. After midnight UTC, that day can exclude a new billing observation.
 const revenueOn=at.toISOString().slice(0,10)
 const [{rows},told]=await Promise.all([openTerms(db,book,decisions.results,today,revenueOn),noticesTold(db)])
 return [...listNoticeDays(rows,told,(_,left,endsOn)=>left<NOTICE_AHEAD&&(left>=0||endsOn>=today)),
  ...rows.filter(justEnds).map(row=>noticeDay(row,told,row.dueOn!,row.daysLeft!,true)).filter(({left})=>left>=0&&left<ENDS_AHEAD)]
  .sort((a,b)=>place(a)-place(b)||nearest(a,b))
}
type Terms=Awaited<ReturnType<typeof openTerms<Account&{ownerId:unknown}>>>['rows']
type ToldOf=Awaited<ReturnType<typeof noticesTold>>
/** Open terms that stop on their last day unless somebody acts. A subscription without a recorded contract goes on by itself. */
const justEnds=({term,dueOn,held,answered,termless,account,beside,notice}:Terms[number])=>!answered&&!held&&dueOn!==null&&(notice.day===null||notice.day===dueOn)
 &&term?.autoRenew!==true&&!term?.sourceKind&&!(termless&&(beside||account.subscription&&!account.subscription.endsOn))
/** What is ahead comes before what went by, so a long backlog holds nothing back that still has time. */
const place=({left,justEnds}:NoticeDay)=>left<0?2:justEnds?1:0
const nearest=(a:NoticeDay,b:NoticeDay)=>Number(a.left<0)-Number(b.left<0)||(a.left<0?b.left-a.left:a.left-b.left)||a.name.localeCompare(b.name)||a.accountId.localeCompare(b.accountId)
const noticeDay=({account,term,dueOn,currency,arrMinor,notice,questions}:Terms[number],told:ToldOf,day:string,left:number,justEnds:boolean):NoticeDay=>({
 accountId:account.id,name:account.name,renewalId:term?.id??null,day,left,endsOn:dueOn!,justEnds,assumed:notice.assumed,
 yearly:term?.apart==='question'?null:arrMinor!==null&&currency?{minor:arrMinor,currency,confirmed:true}:account.moveIn?sheetYearly(account.moveIn):null,
 inDoubt:questions.map(({subscriptionId,billed})=>({subscriptionId,currency:billed.currency,yearlyMinor:billed.arrMinor})),
 autoRenew:term?.autoRenew??null,offer:term?.offer?{decision:term.offer.decision,sentOn:term.offer.sent?.sentOn??null}:null,
 ownerId:account.ownerId===null?null:String(account.ownerId),namedFor:account.moveIn?.owner?.name??null,told:told(account.id,day)})
/** What is ahead comes first, the nearest day leading. Then what went by, the latest first. */
export const listNoticeDays=(rows:Terms,told:ToldOf,wanted:(day:string,left:number,endsOn:string)=>boolean):NoticeDay[]=>rows.flatMap(row=>{
 const {day,left}=row.notice
 return row.answered||day===null||left===null||row.dueOn===null||!wanted(day,left,row.dueOn)?[]:[noticeDay(row,told,day,left,false)]
}).sort(nearest)

export interface Colleague {id:string;name:string;email:string;role:string;status:string;portal:number;coverId:string|null}
/** Everybody who can be named for a customer, with who covers for them today. */
export const colleagues=async(db:D1Database,today:string)=>new Map((await stmt(db,`SELECT id,display_name AS name,email,role,status,NOT(${COLLEAGUE}) AS portal,
 (SELECT w.cover_id FROM buoy_away w WHERE w.person_id=oa_operators.id AND w.starts_on<=? AND w.ends_on>=?) AS coverId
 FROM oa_operators ORDER BY created_at,id`,today,today).all<Colleague>()).results.map(person=>[person.id,person]))
