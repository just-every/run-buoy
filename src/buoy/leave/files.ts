import {carriedTaskId} from '../carried-work'
import {majorAmount} from '../currencies'
import {nameKey,plainAddress} from '../migrate/addresses'
import {stoppedNow} from '../outreach/recorded-stops'
import {ownKeys} from '../outreach/stops'
import {conflicting,termFor} from '../renewals/decisions'
import {renewalBasis} from '../renewals/agreements'
import {quantityText} from '../renewals/offer-match'
import {offerWorth} from '../revenue/model'
import type {CompanyRecords} from './records'

type Table=(records:CompanyRecords)=>unknown[][]
const day=(at:unknown)=>typeof at==='string'?at.slice(0,10):null
const amount=(minor:number|null|undefined,currency:string|undefined)=>minor==null||!currency?null:majorAmount(minor,currency)
/** Each file starts with the customer, by the ID they had in the previous product too when there was one. */
const customer=({named}:CompanyRecords,id:string|null)=>[id,named.get(id!)??null]
const first=['Customer ID','Customer']

/** Whether terms run today, and what is recorded about their end. A customer who gave notice is still in force until the last day. */
function standing({contracts,outcomes,terms,disputedIds}:CompanyRecords,id:string,renewalDate:string){
 const mine=contracts.filter(row=>row.accountId===id),state=(['in force','not started','ended'] as const).find(state=>mine.some(row=>row.state===state))
 const ends=new Set([renewalDate,...mine.filter(row=>row.state===state).map(row=>row.contract.contractEnd)])
 const answer=outcomes.find(row=>row.accountId===id&&row.endsOn===renewalDate)
  ??outcomes.find(row=>row.accountId===id&&(ends.has(row.endsOn!)||row.accountDate===renewalDate))
 const term=answer?.endsOn&&termFor(terms,{id,renewalDate:answer.endsOn})
 const outcome=term&&conflicting(term)||answer?.renewalId&&disputedIds.has(answer.renewalId)?'conflicting decisions':term&&term.ambiguous?'review renewals':answer?.outcome
 return [state??'not recorded',outcome,answer?.endsOn]
}
const customers:Table=records=>[
 [...first,'Contract','Recorded outcome','Outcome is for terms to','Previous product','ID there','Owner','Owner email','Last covered day','Notice days','Where the date comes from','Invoice','Invoice currency','Invoice total','Credits','Paid','Invoice due','Invoice seen on',
  'Open support tickets','Urgent tickets','Support seen on','Contract amount there','Currency there'],
 ...records.accounts.map(({id,name,owner,ownerEmail,renewalDate,noticeDays,renewalEvidence,billing,support,moveIn})=>[id,name,
  ...standing(records,id,renewalDate),moveIn?.source,moveIn?.sourceId,
  // A colleague the previous product named, who has not signed in here, is still the one who looks after them.
  ...(ownerEmail?[owner,ownerEmail]:[moveIn?.owner?.name,moveIn?.owner?.email]),renewalDate,noticeDays,renewalEvidence,
  billing?.reference,billing?.currency,...(billing?[billing.totalMinor,billing.creditsMinor,billing.allocatedMinor].map(minor=>amount(minor,billing.currency)):[null,null,null]),billing?.dueDate,billing?.observedAt,
  // Until signed terms are recorded, this is the only price Buoy holds for a customer.
  support?.openTickets,support?.urgentTickets,support?.observedAt,moveIn?.contract?.amount,moveIn?.contract?.currency])]

// A request for no mail or no surveys must survive the way out as it survived the way in.
const people:Table=records=>{
 const noSurveys=(accountId:string,name:string,address:string|null)=>[nameKey(accountId,name),...ownKeys(address)].some(key=>records.surveyStops.has(key))
 const seen=new Set<string>(),rows:unknown[][]=[]
 const add=(accountId:string,name:string,address:string|null,stopped:boolean,mail:string|undefined,source:string)=>{
  const email=plainAddress(address),key=JSON.stringify([accountId,name.toLowerCase(),email])
  if(seen.has(key))return
  seen.add(key);rows.push([...customer(records,accountId),name,address,stopped||stoppedNow(records.stops,records.yes,accountId,{name,email:address,mail})?'yes':'no',noSurveys(accountId,name,address)?'yes':'no',source])
 }
 // An opt-out on a message here stands whatever was recorded since. The export's own word gives way to a later yes.
 for(const {accountId,name,email,stopped} of records.people)add(accountId!,name!,email,!!stopped,undefined,'Recorded in Buoy')
 for(const {id,moveIn} of records.accounts)for(const contact of moveIn?.contacts??[])add(id,contact.name,contact.email,false,contact.mail,moveIn!.source)
 return [[...first,'Person','Email','Asked for no mail','Asked for no surveys','Source'],...rows]
}

const contracts:Table=records=>[
 [...first,'First day','Last covered day','State','Product','Quantity','Currency','Amount','Amount is per','Entitlements','Reference','Confirmed on','Recorded at'],
 ...records.contracts.flatMap(({accountId,contract,state,recordedAt})=>contract.lines.map(line=>[...customer(records,accountId),contract.contractStart,contract.contractEnd,state,
  line.product,line.quantity,contract.currency,amount(line.amountMinor,contract.currency),line.frequency==='monthly'?'month':'year',line.entitlements,contract.source.reference,contract.source.confirmedOn,recordedAt]))]

const renewals:Table=records=>[
 [...first,'First day','Last covered day','Currency','Amount a year before','Decision','Amount a year after','Decided on','Reason','Evidence','Forecast','Risk reasons','Offered','Offered for the term','Offered months','Offered from','Offered quantities','Offer sent on','Signed on','Signed document','Renews by itself','Agreed notice days','Price increase','Termination','Counted','Sum comes from','Day comes from','Open question','Sum in doubt'],
 ...records.renewals.map(({accountId,term,disputed,sourceIssue,excluded,opposing,paperwork,reason,evidence,answer,answeredAt})=>{
  // A term nobody confirmed stays blank. It is unknown, not a no.
  const {offer,signature,autoRenew,noticeDays,priceUplift,terminationRights}=paperwork,worth=offer?.decision==='offer'?offerWorth(offer):null
  const {counted,sumFrom,dayFrom,questions}=renewalBasis(term),from={contract:'recorded contract',stripe:'Stripe'}
  // A subscription names the day its next period starts. The column holds the last day the customer paid for.
  const last=dayFrom==='stripe'?new Date(Date.parse(term.renewalDate)-86400000).toISOString().slice(0,10):term.renewalDate
  // An account answer carries no rate, even if a prior deferral did.
  const after=sourceIssue||disputed||answer&&answer!==term.outcome?null:term.resultArrMinor
  const latest=sourceIssue?.latest
  const rates=sourceIssue?(sourceIssue.gap==='missing_source'?'Original contract missing. ':'Conflicting contract rates for the same dates. ')+
   'At approval, '+term.currency+' '+amount(term.expectedArrMinor,term.currency)+' a year before'+
   (term.resultArrMinor==null?'':' and '+amount(term.resultArrMinor,term.currency)+' after')+'. '+
   (latest?'Check contract '+latest.id+' at '+latest.currency+' '+amount(latest.arrMinor,latest.currency)+' a year.':'Check contract history.'):null
  const review=disputed?'Conflicting decisions. '+opposing.map(a=>'Account recorded '+a.outcome+' on '+day(a.answeredAt)+' · '+a.evidence+'. ').join('')+
   (term.resultArrMinor==null?'':'Named approval recorded '+term.currency+' '+amount(term.resultArrMinor,term.currency)+' a year. ')+'Review the original approvals.':excluded
  return [...customer(records,accountId),term.contractStart,last,term.currency,amount(sourceIssue?null:term.expectedArrMinor,term.currency),answer??term.outcome??'not decided',amount(after,term.currency),day(answeredAt??term.approvedAt),
   reason,evidence,term.forecast,term.riskReasons.join('; '),offer&&(offer.decision==='offer'?'yes':'no'),offer?.decision==='offer'?amount(worth?.termMinor,offer.currency):null,...(offer?.decision==='offer'?[offer.months,offer.firstDay,offer.quantities&&quantityText(offer.quantities)]:[null,null,null]),offer?.sent?.sentOn,signature?.signedOn,signature?.documentUrl,
   autoRenew&&(autoRenew.value?'yes':'no'),noticeDays?.value,priceUplift?.value,terminationRights?.value,
   counted&&!excluded?'yes':'no',from[sumFrom],from[dayFrom],[review,rates,...questions.map(({words})=>words)].filter(Boolean).join(' ')||null,questions.map(({billed})=>`${billed.currency} ${majorAmount(billed.arrMinor,billed.currency)}`).join('; ')||null]
 })]

const work:Table=records=>{
 const here=new Set(records.tasks.map(task=>task.id))
 const said=new Map(records.accounts.flatMap(({id,moveIn})=>(moveIn?.openWork??[]).map(item=>[carriedTaskId(id,item.id),item.detail] as const)))
 return [[...first,'Task','Due','Person','State','Done on','Result','Evidence'],
  ...records.tasks.map(({id,accountId,title,dueOn,owner,completedAt,outcome,evidence})=>[...customer(records,accountId),title,dueOn,owner,completedAt?'done':'open',day(completedAt),outcome,[evidence,said.get(id!)].filter(Boolean).join(' · ')||null]),
  // Work the previous product had open and nobody has turned into a task yet.
  ...records.accounts.flatMap(({id,moveIn})=>(moveIn?.openWork??[]).filter(item=>!here.has(carriedTaskId(id,item.id)))
   .map(item=>[...customer(records,id),item.title,item.dueDate,item.assignee,'open, only in the record from '+moveIn!.source,null,null,item.detail])),
  // A playbook that came without its steps is still one that was running.
  ...records.accounts.flatMap(({id,moveIn})=>(moveIn?.playbooks??[]).filter(play=>!play.done.length&&!play.remaining.length)
   .map(play=>[...customer(records,id),play.name,null,null,'open, playbook from '+moveIn!.source,null,null,play.startedOn&&'Started on '+play.startedOn])),
  ...records.accounts.flatMap(({id,moveIn})=>(moveIn?.playbooks??[]).flatMap(play=>[...play.done.map(step=>[step,'done'] as const),...play.remaining.map(step=>[step,'open'] as const)]
   .map(([step,state])=>[...customer(records,id),play.name+': '+step,null,null,state+', playbook step from '+moveIn!.source,null,null,null])))]
}

const notes:Table=records=>[
 [...first,'Date','Kind','Text','By'],
 ...records.accounts.flatMap(({id,moveIn})=>(moveIn?.notes??[]).map(note=>[...customer(records,id),note.on,'Note from '+moveIn!.source,note.text,null])),
 ...records.accounts.flatMap(({id,moveIn})=>moveIn?.healthScore==null?[]:[[...customer(records,id),null,'Health score from '+moveIn.source,moveIn.healthScore,null]]),
 ...records.judgements.map(({accountId,at,rating,reason,by})=>[...customer(records,accountId),day(at),'Judgement: '+rating,reason,by]),
 ...records.handovers.map(({accountId,at,note,giver,taker})=>[...customer(records,accountId),day(at),`Handed from ${giver??'nobody'} to ${taker??'nobody'}`,note,null]),
 ...records.answers.map(({accountId,at,done,by})=>[...customer(records,accountId),day(at),'Done for a customer who asked for contact',done,by])]

const messages:Table=records=>[
 [...first,'Asked to send','Message','Person','Route','State','Cause','Answer','Answered at','Dealt with at'],
 ...records.messages.map(({accountId,requestedAt,message,person,route,status,reason,response,respondedAt,dealtWithAt})=>[...customer(records,accountId),requestedAt,message,person,route,status,reason,response,respondedAt,dealtWithAt])]

/** Everything a company needs to go on in another product, one table a file. */
export const companyFiles={customers,people,contracts,renewals,work,notes,messages} satisfies Record<string,Table>
export type CompanyFile=keyof typeof companyFiles
