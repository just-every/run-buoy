import type {JsonSchema} from '../../modules/agent-door/index.ts'
import type {state} from '../accounts'
import {ENDS_AHEAD,listNoticeDays} from '../notice/days'
import {noticeReaders} from '../notice/readers'
import {noticesTold} from '../notice/told'
import {openTerms} from '../renewals/open-terms'
import {NOTICE_AHEAD} from './notice-signals'
import {refusal} from './refusal'
import {identifier,objectSchema} from './schema'

const LIMIT=50
export const noticeDefinition=`noticeMail is the weekly staff mail switch for everyone, on by default even with no rows. mailConfigured reports only the scheduler’s local mail configuration check. Neither an empty list nor missing mail setup proves a pause. Before a draft-only import, verify noticeMail is false on a fresh read with complete coverage and zero omitted rows. If the evidence is missing or partial, hold the import. To pause, an owner or administrator opens Task reminders and cover at /app#task-cover, sets Weekly mail about last notice days to Off and chooses Save reminder timing. Read again to confirm.
Last days to give notice in [from,to) on terms that have not ended and have no recorded answer, nearest first, then those already gone by. goesTo is the intended recipient for the weekly list of the next ${NOTICE_AHEAD} days, even if mail is unconfigured. why explains a substitute or no recipient. told gives each person’s latest recorded mail about the day and its status, excluding refusals. If told is empty, flag the day to your owner. yearlyMinor is a yearly rate. amountConfirmed false means only the sheet the customer was moved in with states it. inDoubt is what a Stripe subscription bills that may be this agreement or a second one. It is in no other amount, and buoy.renewal.agreement answers it. periodConfirmed false means the notice period on the account is assumed for these terms. renewsItself null means nobody confirmed what the terms do when nobody acts. Terms that end without a notice period or automatic renewal have no such day and no row here. The same mail names each of them once, up to ${ENDS_AHEAD} days before its end. Find them earlier in the worklist by dueOn.`
/** The list of the weekly mail as an agent reads it, for the days it asks about. */
export async function noticeRows(db:D1Database,book:Awaited<ReturnType<typeof state>>,{from,to,asOf}:{from:string;to:string;asOf:string}){
 const {noticeMail}=book.settings.tasks
 if(typeof noticeMail!=='boolean')throw refusal('read_failure')
 const today=asOf.slice(0,10),{rows,warning}=await openTerms(db,book.accounts,book.decisions,today)
 const days=listNoticeDays(rows,await noticesTold(db),(day,_,endsOn)=>day>=from&&day<to&&endsOn>=today),{readers}=await noticeReaders(db,days,today)
 const nobody=(why:string)=>({goesTo:null,why})
 // Whoever is mailed comes after a colleague who asked for no mail, and speaks for the day.
 const goesTo=new Map([...readers].sort((a,b)=>Number(b.silent)-Number(a.silent)).flatMap(({person,days,silent})=>days.map(({accountId,day,why})=>[accountId+' '+day,
  !noticeMail?nobody('The weekly mail is switched off here.'):silent?nobody(`${person.name} asked for no mail, so nobody is mailed about this day.`):{goesTo:person.name,why}] as const)))
 return {noticeMail,rows:days.slice(0,LIMIT).map(({accountId,name,renewalId,day,left,endsOn,assumed,yearly,inDoubt,autoRenew,offer,told})=>({accountId,name,renewalId,day,daysLeft:left,endsOn,periodConfirmed:!assumed,
  currency:yearly?.currency??null,yearlyMinor:yearly?.minor??null,amountConfirmed:yearly?.confirmed??null,inDoubt,renewsItself:autoRenew,offerSentOn:offer?.sentOn??null,
  goesTo:null,why:null,...goesTo.get(accountId+' '+day),told:told.map(({name,on,mail})=>({name,on,mail}))})),
  omitted:Math.max(days.length-LIMIT,0),coverage:warning?'partial':'complete',reason:warning??'Every visible account with a known notice period assessed. One without a notice period has no such day until somebody records it.'}
}
const text={type:'string'},nullable={type:['string','null']},flag={type:['boolean','null']}
const fields=(properties:Record<string,JsonSchema>)=>objectSchema(properties,Object.keys(properties))
export const noticeFields={
 noticeMail:{type:'boolean',description:'Whether weekly staff notice mail is enabled for this installation. Only false confirms the switch is off.'},
 mailConfigured:{type:'boolean',description:'Whether the weekly mailer’s local configuration check passes. This does not verify delivery.'},
 rows:{type:'array',maxItems:LIMIT,items:fields({
 accountId:identifier,name:text,renewalId:nullable,day:text,daysLeft:{type:'integer'},endsOn:text,periodConfirmed:{type:'boolean'},
 currency:nullable,yearlyMinor:{type:['integer','null'],minimum:0},amountConfirmed:flag,
 inDoubt:{type:'array',items:fields({subscriptionId:text,currency:text,yearlyMinor:{type:'integer',minimum:0}})},renewsItself:flag,offerSentOn:nullable,goesTo:nullable,why:nullable,
 told:{type:'array',items:fields({name:text,on:text,mail:text})},
})},omitted:{type:'integer',minimum:0}}
