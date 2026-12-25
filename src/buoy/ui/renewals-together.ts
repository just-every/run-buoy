import {TOGETHER_PATH} from '../renewals/judged'
import {months} from '../renewals/offer-match'
import type {OfferRow} from '../renewals/together-offers'
import type {OutcomeRow,Price} from '../renewals/together-outcomes'
import {pageSize,type Together,type TogetherResult,type TogetherRow} from '../renewals/together'
import {actorName} from './band'
import {apiCall} from './actions'
import {button,date,escape,form,hidden,money,section} from './html'
import {linkedOffers,type LinkedOffer} from './together-link'
import {canManage,type Api,type Fields,type State} from './types'

export const togetherPath=TOGETHER_PATH,togetherAction='renewals-together'
const door='/api/buoy/renewals/together',tick='yes:'
export const togetherStyle=`#together { margin-bottom: 18px; } #together [hidden] { display: none; } #together dl { grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px 18px; } #together h3 { margin: 0 0 10px; } #together label.check { min-height: 44px; align-items: center; font: inherit; } #together .reasons { margin-bottom: 12px; } #together blockquote, #together dd, #together li { overflow-wrap: anywhere; }`

/** One press: only what was ticked, each with the seal of what was read. */
export async function answerTogether(send:<T>(url:string,body:unknown)=>Promise<T>,fields:Fields){
 const items=Object.keys(fields).filter(name=>name.startsWith(tick)).map(name=>JSON.parse(fields[name]) as unknown)
 if(!items.length)throw new Error('Nothing was ticked, so nothing was approved. Tick each renewal you have read and mean.')
 return (await send<{results:TogetherResult[]}>(door,{items})).results
}

const renewalHref=(id:string)=>'/app/renewals?renewal='+encodeURIComponent(id)
const priceText=({currency,arrMinor,termMinor,months:length}:Price)=>length===null||termMinor===null?money(arrMinor,currency)+' a year':`${money(termMinor,currency)} for ${months(length)}`+(length===12?'':`, ${money(arrMinor,currency)} a year`)
const facts=(rows:[string,string|null|undefined][])=>'<dl>'+rows.filter(([,value])=>value).map(([name,value])=>`<div><dt>${name}</dt><dd>${value}</dd></div>`).join('')+'</dl>'
const running=(row:{runningTo:string;runningNoticeDay:string|null})=>`${date(row.runningTo)}<br>${row.runningNoticeDay?'Last day to give notice '+date(row.runningNoticeDay):'Notice period not confirmed'}`

function outcomeBody(row:OutcomeRow,twice:boolean){
 const next:[string,string][]=row.firstDay&&row.lastDay?[['Length',row.price?.months?months(row.price.months):'Not a whole number of months'],['First day',date(row.firstDay)],['Last covered day',date(row.lastDay)],
   ['Last day to give notice',row.noticeDay?date(row.noticeDay):'Notice period not confirmed']]:row.leaves?[]:[['Length, first day and last day to give notice','Not stated in this answer']]
 return facts([['Price',row.price?priceText(row.price):'No further term'],['Until now',priceText(row.before)],...next,['The running terms end',running(row)]])
  +`<ul class="reasons">${row.words.map(part=>`<li>${escape(part)}</li>`).join('')}</ul>`
  +(twice?'<p><strong>Two answers of this customer wait here.</strong> Approving one changes the customer, so the other then has to be prepared again.</p>':'')
  +`<p>Prepared by ${actorName(row.preparedBy)} on ${date(row.preparedAt)}</p>`
}
type Offer=Extract<OfferRow,{kind:'offer'}>
const each={monthly:'Each month',annual:'Each year',term:'The whole term'}
function offerBody(row:Offer){
 const {message,rate}=row
 return facts([['Price',priceText(row.price)],['Price is for',`${each[rate.frequency]}: ${money(rate.amountMinor,row.price.currency)}`],['Until now',priceText(row.before)],['Length',months(row.price.months!)],['For',escape(row.quantities??'No quantity stated')],['First day',date(row.firstDay)],['Last covered day',date(row.lastDay)],
   ['Last day to give notice',row.noticeDay?`${date(row.noticeDay)}<br>if the notice period stays ${row.noticeDays} days`:'Notice period not confirmed'],['The running terms end',running(row)],['Reason or reference',escape(row.reference)],['Replaces your saved decision',row.replaces&&escape(row.replaces)],
   ['Who gets the message',message&&`<strong>${escape(message.name)}</strong><br>${escape(message.email)}`],['How you know they want it',message&&escape(message.source)],['Sent from',message&&escape(message.sender??'Not set')]])
  +(message?.first?`<p>The first message about this renewal went to ${escape(message.first.contact??'somebody else')} on ${date(message.first.day)}. This is the second and last one.</p>`:'')
  +(message?`<h4>Every word they read</h4><blockquote>${escape(message.words).replaceAll('\n','<br>')}</blockquote>`:row.settled||row.problem?'':'<p>Saves the offer. Nothing is sent to the customer.</p>')
}

/** What is ticked goes back with its seal. What cannot be approved has no box, and says why. */
function rowView(row:TogetherRow,index:number,rows:TogetherRow[],offers:LinkedOffer[]){
 const title=`<strong>${escape(row.account)}</strong>${row.kind==='unusable'?'':' · '+escape(row.what)}`,link=row.renewalId?`<p><a href="${escape(renewalHref(row.renewalId))}">Open this renewal</a></p>`:''
 const held=row.kind==='outcome'?null:row.problem??row.settled
 if(row.kind==='unusable'||held)return `<li class="record"><h3>${title}</h3><p><strong>${row.kind==='offer'&&row.settled?'Nothing to approve.':'Cannot be approved here.'}</strong> ${escape(held)}</p>${row.kind==='offer'?offerBody(row):''}`
  +(row.kind==='offer'&&row.settled?link:`<p><a href="${escape(offers[index].page)}">Change this one on its own page</a></p>`)+'</li>'
 const item=row.kind==='outcome'?{kind:row.kind,renewalId:row.renewalId,accountId:row.accountId,proposalId:row.proposalId,seal:row.seal}:{kind:row.kind,renewalId:row.renewalId,asked:row.asked,seal:row.seal}
 return `<li class="record"><h3><label class="check"><input type="checkbox" name="${tick}${index}" value="${escape(JSON.stringify(item))}"><span>${title}</span></label></h3>`
  +(row.kind==='outcome'?outcomeBody(row,rows.some(other=>other!==row&&other.kind==='outcome'&&other.accountId===row.accountId)):offerBody(row))+link+'</li>'
}

const said:Record<TogetherResult['status'],string>={failed:'Not approved',changed:'Not approved',partly:'Look at this one',done:'Done',already:'Already there'}
function resultsView(results:TogetherResult[]){
 const order=Object.keys(said),count=(...states:string[])=>results.filter(result=>states.includes(result.status)).length
 const summary=[[count('done'),'done'],[count('already'),'there already'],[count('partly'),'to look at'],[count('changed','failed'),'not approved']].filter(([number])=>number).map(([number,words])=>number+' '+words).join(', ')
 return section('What your press did',`<p role="status"><strong>${summary}.</strong></p><ul class="journal">${results.toSorted((a,b)=>order.indexOf(a.status)-order.indexOf(b.status)).map(({account,renewalId,status,message})=>
  `<li class="record"><p><strong>${said[status]}: ${renewalId?`<a href="${escape(renewalHref(renewalId))}">${escape(account)}</a>`:escape(account)}.</strong> ${escape(message)}</p></li>`).join('')}</ul>`,'together-results').replace('<section','<section data-answer')
}

/** One page on which the owner reads several prepared answers or offers and says yes to those they tick. */
export async function togetherPage(api:Api,request:Request,state:State,results?:TogetherResult[]){
 if(!canManage(state))return section('Approve several renewals','<p>Only the owner or an administrator can approve renewals.</p>')
 const query=new URL(request.url).searchParams,offers=linkedOffers(query),asked=Math.max(0,Math.floor(Number(query.get('from'))||0))
 const size=pageSize(offers.map(offer=>offer.asked)),start=offers.length?Math.min(asked,offers.length-1):asked,shown=offers.slice(start,start+size)
 const here=(at:number)=>togetherPath+'?'+new URLSearchParams([['from',String(at)],...[...query].filter(([name])=>name!=='from'&&name!=='success')])
 let page:Together
 try{page=await apiCall<Together>(api,request,door+'?'+(offers.length?'offers='+encodeURIComponent(JSON.stringify(shown.map(offer=>offer.asked))):'from='+start))}catch(caught){
  // After a press its answer comes first, also when nothing more can be read in this request.
  if(request.method!=='POST')throw caught
  return (results?resultsView(results):'')+section('What still waits could not be read',`<p>${results?'What your press did stands above. ':'Buoy cannot tell what your press did. '}<a href="${escape(here(start))}">Open this page again</a>, read what still waits and tick it. Nothing is done twice.</p>`)
 }
 const {rows,outdated}=page,total=offers.length||page.total,from=offers.length?start:page.from
 const more=total>rows.length?`<p>This page shows ${from+1} to ${from+rows.length} of ${total}. One press answers this page only.${from?` <a href="${escape(here(Math.max(0,from-size)))}">Show the ones before</a>`:''}${from+rows.length<total?` <a href="${escape(here(from+rows.length))}">Show the next ones</a>`:''}</p>`:''
 const intro=offers.length?'<p>These offers were filled in for you. Read each one and tick what you mean. Nothing is saved or sent before you press, and the customers have agreed to nothing by it. You can change an offer until the customer’s answer is recorded. A message that left cannot be taken back.</p>'
  :'<p>These answers of customers were prepared for you. Read each one and tick what you mean. Each is recorded on its own, as if you had approved it on its renewal, and none can be undone.</p>'
 // Enter in a tick box presses the first button of a form. This one closes a dialog, and there is none, so only the button at the end approves.
 const body=rows.length?intro+more+form('together',here(from),hidden('action',togetherAction)+'<button type="submit" formmethod="dialog" hidden></button>'+`<ul class="journal">${rows.map((row,index)=>rowView(row,index,rows,shown)).join('')}</ul>`
   +(rows.some(row=>row.kind!=='unusable'&&row.seal)?'<p>Nothing is ticked for you. What changed since this page was drawn is not approved, and the answer names it.</p>'+button('Approve what I ticked'):'')).replace(' data-draft','')+more
  :'<p>No prepared answer waits for you.</p>'
 return (results?resultsView(results):'')+section(offers.length?'Offers filled in for you':'Prepared answers that wait for you',body+'<p><a href="/app/renewals">Back to the renewal pipeline</a></p>')
  +(outdated.length?section('Has to be prepared again',`<p>The account or the renewal changed after these were prepared, so nobody can approve them any more.</p><ul class="journal">${outdated.map(({account,renewalId})=>`<li class="record"><a href="${escape(renewalHref(renewalId))}#renewal-approvals">${escape(account)}</a></li>`).join('')}</ul>`,'together-outdated'):'')
}
