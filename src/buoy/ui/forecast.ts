import type {forecastState} from '../renewals/forecast'
import {confirmedContract} from '../renewals/forecast-currencies'
import {outcomeName} from '../renewals/outcome-names'
import {agreementQuestion} from './agreement-question'
import {button,date,disclosure,escape,field,form,hidden,money,section,textarea} from './html'
import {forecastName,recorded,termText} from './renewal-board'
import type {Fields} from './types'
export type ForecastPage=Awaited<ReturnType<typeof forecastState>>
const path='/app/forecast'
const select=(name:string,label:string,values:{id:string;name:string}[],selected:string|null,all=true)=>'<label>'+escape(label)+'<select name="'+name+'" aria-label="'+escape(label)+'">'+(all?'<option value="">All</option>':'')+values.map(v=>'<option value="'+escape(v.id)+'"'+(selected===v.id?' selected':'')+'>'+escape(v.name)+'</option>').join('')+'</select></label>'
type Row=ForecastPage['baseline'][number]
const result=(row:Row|undefined,missing='Open')=>row?.decisionConflict?'Conflicting decisions':row?.sourceIssue?'Recorded outcome · '+outcomeName(row.outcome)+' · change unresolved':outcomeName(row?.outcome)||missing
const review=(r:Row,owner:boolean)=>'/app/accounts/'+encodeURIComponent(r.accountId)+(owner?'#decisions':'')
const change=(delta:number,currency:string)=>delta?(delta<0?'down ':'up ')+money(Math.abs(delta),currency):'no change'
const dates=(r:Row)=>(r.contractStart?date(r.contractStart)+' through ':'')+date(r.renewalDate)
const detailLink=(r:Row)=>'<a href="#forecast-'+escape(r.id)+'">'+escape(r.name)+'</a> · '+dates(r)
const native=(value:number,currency:string)=>escape(currency)+' '+money(value,currency)
// An agreement can use a reviewed subscription rate at approval. In
// that case show both original amounts so the disagreement is clear.
function originalRate(r:Row){
 const source=r.sourceIssue?.original
 return source&&(source.currency!==r.currency||source.arrMinor!==r.nativeArrMinor)
  ?native(source.arrMinor,source.currency)+' a year':null
}

// The signed manager read, filters, group totals and page use the same
// pairs. Complete-book actuals can be unavailable alongside known changes.
function confirmed(data:ForecastPage){
 const disputes=data.records.filter(r=>r.decisionConflict)
 const issues=data.records.filter(r=>!r.apart&&r.sourceIssue)
 const known=data.records.filter(confirmedContract)
 const totals=data.summary.currencies.map(({currency,confirmed:c})=>{
  if(!c.contracts)return ''
  const {comparable,contracts,renewed,churned,unresolvedSources,resolvedDueArrMinor:before,resultArrMinor:after}=c
  const title='<h3>'+escape(currency)+' · '+comparable+' of '+contracts+(contracts===1?' contract':' contracts')+' comparable</h3>'
  const held=unresolvedSources?'<p>'+unresolvedSources+(unresolvedSources===1?' original rate needs':' original rates need')+' review.</p>':''
  if(before===null||after===null)return title+'<p>'+(comparable?'Total exceeds the supported amount.':'Before and after amounts unavailable.')+'</p>'+held
  const breakdown=[['Retained',c.retainedArrMinor],['Expansion',c.expansionArrMinor],['Contraction',c.contractionArrMinor],['Lost',c.lostArrMinor]] as const
  return title+'<p><strong>'+renewed+' renewed · '+churned+' churned</strong> · '+money(before,currency)+' → '+money(after,currency)+' a year, '+change(after-before,currency)+'</p>'+
   '<p>'+breakdown.map(([label,n])=>label+' '+money(n!,currency)).join(' · ')+'</p>'+held
 }).join('')
 if(!totals&&!disputes.length)return ''
 const links=known.map(r=>'<li>'+detailLink(r)+' · '+escape(result(r))+' · '+native(r.nativeArrMinor,r.currency)+' → '+money(r.actualNativeMinor,r.currency)+'</li>')
 const list=links.length?'<details><summary>See '+(links.length===1?'the confirmed result':links.length+' confirmed results')+'</summary><ul class="reasons">'+links.join('')+'</ul></details>':'<p>No confirmed results for recorded contracts.</p>'
 const checks=disputes.map(r=>'<li><a href="'+review(r,data.mayAnswer)+'">'+escape(r.name)+'</a> · '+date(r.renewalDate)+'</li>')
 const terms=issues.map(r=>{
  const {gap,latest}=r.sourceIssue!,paper=originalRate(r)
  return '<li>'+detailLink(r)+' · '+native(r.nativeArrMinor,r.currency)+' a year at approval. '+
   (gap==='missing_source'?'The original contract is missing. ':paper?'Original contract · '+paper+'. ':'')+
   (latest?'The contract now shows '+native(latest.arrMinor,latest.currency)+' a year.':'')+'</li>'
 })
 return section('Confirmed renewal changes','<p>'+date(data.window.start)+' through '+date(data.window.end)+' UTC. Yearly rates before and after renewal for the same recorded contracts. Only known pairs count in either amount. Portfolio retention tracks account balances and can cover different accounts.</p>'+totals+list+
  (terms.length?'<div class="judgment"><h3>Check contract rates</h3><p>These decisions are final. The yearly changes are unresolved. '+(data.mayAnswer?'Compare the signed terms in each account’s contract history.':'Ask an owner or administrator to compare the signed terms with the account’s contract history.')+'</p><ul class="reasons">'+terms.join('')+'</ul></div>':'')+
  (checks.length?'<div class="judgment"><h3>Conflicting decisions</h3><p>These approvals are excluded. '+(data.mayAnswer?'Compare the evidence on each account.':'Ask an owner or administrator to compare the evidence.')+'</p><ul class="reasons">'+checks.join('')+'</ul></div>':''),'forecast-confirmed')
}

function contractReview(r:Row,owner:boolean,captured=false){
 if(!r.sourceIssue)return ''
 const {latest}=r.sourceIssue,paper=originalRate(r)
 return '<h4>'+(captured?'Unresolved in the retained week':'Yearly change unresolved')+'</h4><dl><dt>Contract dates</dt><dd>'+dates(r)+'</dd><dt>Rate at approval</dt><dd>'+native(r.nativeArrMinor,r.currency)+' a year</dd>'+
  (paper?'<dt>Original contract</dt><dd>'+paper+'</dd>':'')+
  '<dt>Approved result (history only)</dt><dd>'+(r.approvedArrMinor==null?'Unavailable':native(r.approvedArrMinor,r.currency)+' a year')+'</dd>'+
  (r.approvedSource?'<dt>Approval evidence</dt><dd>'+escape(r.approvedSource)+'</dd>':'')+
  '<dt>Contract '+(captured?'at capture':'on record')+'</dt><dd>'+(latest?native(latest.arrMinor,latest.currency)+' a year · confirmed '+date(latest.on)+' · recorded '+date(latest.recordedAt)+' · '+escape(latest.id):'Missing')+'</dd></dl>'+
  (owner&&!captured?'<p><a href="/app/accounts/'+encodeURIComponent(r.accountId)+'#contract-history">Review contract history</a></p>':'')
}
const amount=(n:number|null)=>n===null?'Unavailable':money(n,'USD')
export function forecastPage(query:URLSearchParams,data:ForecastPage,fields?:Fields,scoped=false){
 const w=data.window,back=new URLSearchParams([...query].filter(([k])=>['period','start','on','ownerId','teamId','segmentId','snapshotId'].includes(k))).toString()
 const changes=confirmed(data)
 let body=section('Renewal forecast','<p>These forecasts are judgments, not guaranteed predictions or proof of causation. Evaluation day '+date(w.on)+'. Even for earlier dates, the current figures use the evidence available today.</p>'+
  '<details><summary>How to read the forecast</summary><p>'+escape(data.interpretation)+'</p></details>'+
  '<p>'+(changes?'<a href="#forecast-confirmed">Compare confirmed changes</a> · ':'')+(scoped?'<a href="/app">Accounts</a> · <a href="/app/revenue">Portfolio retention</a>':'<a href="/app/renewals">Renewal pipeline</a> · <a href="/app/revenue">Reporting rates and retention</a>')+'</p><form method="get" action="'+path+'">'+select('period','Forecast period',[{id:'month',name:'Month'},{id:'quarter',name:'Quarter'}],w.period,false)+field('start','Period start (first UTC day)',w.start,'date')+field('on','Evaluation day',w.on,'date')+select('ownerId','CSM',data.filters.people,query.get('ownerId'))+select('teamId','Team',data.filters.teams,query.get('teamId'))+select('segmentId','Segment',data.filters.segments,query.get('segmentId'))+select('snapshotId','Compare weekly snapshot',data.snapshots.map(s=>({id:s.id,name:s.weekStart+' week · captured '+s.evaluationDay})),data.snapshot?.id??null)+button('Open forecast')+'</form>','forecast-filters')
 body+=changes
 const s=data.summary,p=data.previous,apart=(count:number,usd:number|null)=>count?count+' of '+s.count+' renewals, '+amount(usd)+' a year, at zero in every forecast figure here':'None'
 const paid=(value:number|null,currency:string)=>value===null?'Unavailable':money(value,currency)
 const firm=(currency:string)=>data.records.some(r=>!r.apart&&r.currency===currency&&(r.category==='commit'||!!r.outcome&&r.outcome!=='deferred'))
 body+=section('Forecast totals','<p>'+date(w.start)+' through '+date(w.end)+' · '+escape(w.closed?'Closed period':'Open period')+' · '+s.count+' renewals.</p>'+(s.currencies.length?'<h3>In the currencies your customers pay in</h3><dl>'+s.currencies.map(c=>'<dt>'+escape(c.currency)+', '+c.count+(c.count===1?' renewal':' renewals')+'</dt><dd>'+(c.count?paid(c.expectedMinor,c.currency)+' a year expected. '+(!firm(c.currency)?'Nothing of it is a commit or answered yet.':c.worstMinor===null?'What is a commit or already answered cannot be added up: see the missing sources below.':paid(c.worstMinor,c.currency)+' of it is a commit or already answered.'):'Nothing is counted.')+(c.atRiskMinor?' '+paid(c.atRiskMinor,c.currency)+' is at risk.':'')+(c.inQuestionCount?' '+paid(c.inQuestionMinor,c.currency)+' a year is <a href="#forecast-questions">in doubt</a> and left out.':'')+(c.notOfferedMinor?' '+paid(c.notOfferedMinor,c.currency)+' is not offered another term and left out.':'')+(c.endedMinor?' '+paid(c.endedMinor,c.currency)+' ended without an answer and is left out.':'')+'</dd>').join('')+'</dl><p>An offer you saved changes no amount here until its answer is recorded.</p><h3>In USD</h3>'+(s.currencies.some(c=>c.currency!=='USD')?'<p>One total over all currencies needs an exchange rate for each. Enter them under Reporting rates, or read the amounts above.</p>':''):'')+'<p>ARR is a yearly rate. A contract signed for three months counts four times what it brings.</p><dl><dt>Signed terms in all</dt><dd>'+(s.signedTermUsdMinor===null||!s.count?'Unavailable':amount(s.signedTermUsdMinor))+' · '+s.signedTermCount+' of '+s.count+' terms known.</dd><dt>Not judged</dt><dd>'+s.notJudgedCount+' of '+s.count+' renewals, still without a forecast from anybody</dd><dt>Expected ARR</dt><dd>'+amount(s.expectedUsdMinor)+' a year</dd>'+(s.inQuestionCount?'<dt>In doubt, not in any total</dt><dd>'+amount(s.inQuestionUsdMinor)+' a year. <a href="#forecast-questions">'+(s.inQuestionCount===1?'One question waits':s.inQuestionCount+' questions wait')+' for an answer</a>.</dd>':'')+'<dt>Not offered another term</dt><dd>'+apart(s.notOfferedCount,s.notOfferedUsdMinor)+'</dd><dt>Ended without an answer</dt><dd>'+apart(s.endedCount,s.endedUsdMinor)+'</dd><dt>Commit ARR</dt><dd>'+amount(s.commitUsdMinor)+'</dd><dt>At-risk ARR</dt><dd>'+amount(s.atRiskUsdMinor)+'</dd><dt>Best case ARR</dt><dd>'+amount(s.bestUsdMinor)+'</dd><dt>Worst case ARR</dt><dd>'+amount(s.worstUsdMinor)+'</dd><dt>Previous weekly expected ARR</dt><dd>'+amount(p?.expectedUsdMinor??null)+'</dd><dt>Movement since snapshot</dt><dd>'+amount(p?.expectedUsdMinor!==null&&p?.expectedUsdMinor!==undefined&&s.expectedUsdMinor!==null?s.expectedUsdMinor-p.expectedUsdMinor:null)+'</dd><dt>Actual ARR</dt><dd>'+amount(s.actualUsdMinor)+' · '+s.actualCount+' of '+s.count+' actuals present</dd></dl>','forecast-totals')
 if(data.questions.length)body+=section('Sums in doubt','<p>'+s.currencies.filter(c=>c.inQuestionCount).map(c=>paid(c.inQuestionMinor,c.currency)).join(' and ')+' a year stands in none of the totals above. Nobody has said yet whether these subscriptions are the same agreements as the recorded contracts.</p><ul class="journal">'+data.questions.map(question=>'<li class="record"><h3>'+escape(question.name)+' · '+money(question.billed.arrMinor,question.billed.currency)+' a year</h3>'+agreementQuestion(question,path,back,data.mayAnswer,fields)+'</li>').join('')+'</ul>','forecast-questions')
 body+=section('Closed-period accuracy',data.accuracy?'<dl><dt>Retained forecast</dt><dd>'+amount(data.accuracy.forecastUsdMinor)+'</dd><dt>Actual</dt><dd>'+amount(data.accuracy.actualUsdMinor)+'</dd><dt>Actual minus forecast</dt><dd>'+amount(data.accuracy.errorUsdMinor)+'</dd><dt>Absolute error</dt><dd>'+amount(data.accuracy.absoluteErrorUsdMinor)+'</dd></dl>':'<p>'+escape(w.closed?'Accuracy unavailable until a pre-close snapshot and every actual cover the same cohort.':'Accuracy is shown after the forecast period closes; current outcomes are not a guaranteed prediction.')+'</p>','forecast-accuracy')
 body+=section('Inputs and missing sources',data.gaps.length?'<ul>'+data.gaps.map(g=>'<li>'+escape(g)+'</li>').join('')+'</ul>':'<p>All selected monetary inputs have stated rates; closed actual coverage is listed above.</p>','forecast-gaps')
 const group=(title:string,rows:typeof data.groups.csms,labels:{id:string;name:string}[])=>section(title,rows.length?'<ul class="journal">'+rows.map(r=>'<li class="record"><h3>'+escape(labels.find(p=>p.id===r.id)?.name??(r.id==='unassigned'?'Unassigned':r.id))+'</h3><p>'+r.count+' renewals · ARR a year: expected '+amount(r.expectedUsdMinor)+' · commit '+amount(r.commitUsdMinor)+' · at-risk '+amount(r.atRiskUsdMinor)+' · best '+amount(r.bestUsdMinor)+' · worst '+amount(r.worstUsdMinor)+'</p></li>').join('')+'</ul>':'<p>No group in this selection.</p>')
 body+=group('By CSM',data.groups.csms,data.filters.people)+group('By team',data.groups.teams,data.filters.teams)+group('By segment',data.groups.segments,data.filters.segments)
 body+=section('Renewal inputs and movement',data.records.length?'<ul class="journal">'+data.records.map(r=>{
  const prior=data.baseline.find(b=>b.id===r.id),movement=data.movements.find(m=>m.renewalId===r.id)!,base=hidden('renewalId',r.id)+hidden('revision',fields?.renewalId===r.id?fields.revision:r.revision)+hidden('returnQuery',back)
  const link=scoped||r.decisionConflict?review(r,data.mayAnswer):'/app/renewals?renewal='+encodeURIComponent(r.id)
  const status=recorded(r)?'<strong>'+escape(result(r))+'</strong>':
   escape(r.stage)+' · '+escape(forecastName(r.category))+' · '+escape(result(r))
  const history=prior?.sourceIssue?'<details><summary>Review the rate held out of the retained week</summary>'+contractReview(prior,data.mayAnswer,true)+'</details>':''
  const expectations=r.sourceIssue?'':'<dt>Native source expected ARR</dt><dd>'+money(r.nativeArrMinor,r.currency)+' a year</dd><dt>USD source expected ARR</dt><dd>'+amount(r.usdArrMinor)+(r.usdArrMinor===null?'':' a year')+'</dd>'
  return '<li class="record" id="forecast-'+escape(r.id)+'"><h3><a href="'+link+'">'+escape(r.name)+'</a></h3><p>'+date(r.renewalDate)+' · '+status+'</p>'+(r.basis?'<p>'+(r.sourceIssue?'At approval · ':'')+escape(r.basis)+'</p>':'')+contractReview(r,data.mayAnswer)+history+'<dl><dt>Signed term</dt><dd>'+(r.sourceIssue?'Amount unresolved':escape(termText(r)))+(r.termMinor==null?'':'. Renewing on the same terms brings '+money(r.termMinor,r.currency)+' again')+'.</dd>'+expectations+'<dt>Current forecast ARR</dt><dd>'+amount(r.forecastUsdMinor)+(r.setAside==='not-offered'?'. The owner decided not to offer another term.':r.setAside==='ended'?'. The term ended and no answer is recorded.':'')+'</dd><dt>Actual</dt><dd>'+(r.actualNativeMinor===null?'Unavailable':money(r.actualNativeMinor,r.currency)+' · '+amount(r.actualUsdMinor))+'</dd><dt>Actual source</dt><dd>'+escape(r.actualSource??'No closed actual')+'</dd><dt>Rate</dt><dd>'+escape(r.rate?r.rate.usdPerUnit+' USD per '+r.currency+' · '+r.rate.tableName+' · '+(r.rate.tableRevision??'USD identity')+' · '+r.rate.source:'Missing conversion rate')+'</dd><dt>Retained source</dt><dd>'+escape(r.sourceReference)+' · '+escape(r.sourceVersionId)+'</dd><dt>Snapshot source and rate</dt><dd>'+escape(prior?prior.sourceReference+' · '+(prior.rate?.tableName??'Missing rate')+' · '+(prior.rate?.tableRevision??'USD identity'):'Not present in this snapshot')+' · '+amount(prior?.forecastUsdMinor??null)+'</dd><dt>Snapshot movement</dt><dd>Stage '+escape(movement.previousStage??'Not present')+' → '+escape(movement.currentStage)+'; category '+escape(movement.previousCategory??'Not present')+' → '+escape(movement.currentCategory)+'; outcome '+escape(result(prior,'Open / not present'))+' → '+escape(result(r))+'; USD change '+amount(movement.deltaUsdMinor)+'</dd></dl>'+(r.override?'<p>Override '+escape(r.override.from)+' → '+escape(r.override.to)+' · Reason: '+escape(r.override.reason)+' · '+escape(r.override.actor)+' · '+escape(r.override.at)+'</p>':'')+(r.gaps.length?'<ul>'+r.gaps.map(g=>'<li>'+escape(g)+'</li>').join('')+'</ul>':'')+(r.canOverride?disclosure('Override forecast category','The reason, person and original category remain in source history.',form('forecast-override-'+r.id,path,hidden('action','forecast-override')+base+select('category','Override category',[...(r.category==='not-judged'?[{id:'',name:'Choose a category'}]:[]),{id:'commit',name:'Commit'},{id:'likely',name:'Likely'},{id:'at-risk',name:'At risk'}],fields?.renewalId===r.id?fields.category:r.category==='not-judged'?'':r.category,false)+textarea('reason','Override reason',fields?.renewalId===r.id?fields.reason:'')+button('Record forecast override')),'forecast-override-panel-'+r.id,fields?.renewalId===r.id):'')+'</li>'
 }).join('')+'</ul>':'<p>No renewals in this period and scope.</p>','forecast-inputs')
 body+=section('Retained weekly snapshot',data.snapshot?'<p>Week '+date(data.snapshot.weekStart)+' · evaluated '+date(data.snapshot.evaluationDay)+' · recorded '+escape(data.snapshot.capturedAt)+'. Original source amounts, categories and rates remain retained.</p>':'<p>No snapshot for this period. An owner/admin can capture this week; the hourly job captures once per UTC week.</p>','forecast-snapshot')
 if(data.canSnapshot)body+=form('forecast-snapshot-create',path,hidden('action','forecast-snapshot')+hidden('returnQuery',back)+'<p>Capture the current week once. Repeating this action keeps the original snapshot.</p>'+button('Capture this week’s forecast'))
 return body
}
