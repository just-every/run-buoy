import {Hono} from 'hono'
import type {Bindings} from '../../auth.server'
import {jsonBody} from '../access'
import {auditRecord} from '../audit-records'
import {authority,date,id,insist,now,requirePerson,stmt,text,type Actor} from '../core'
import {snapshot,evaluated,definitions,fence} from '../segments/snapshot'
import {enrollmentPlan,advance} from '../play/engine'
import {outcomeReport} from '../outcomes/report'
import {decisionBook} from '../renewals/decisions'
import {canonicalJson} from '../../modules/import-kit/src/d1/index.ts'
import {get,subjects,signedRevision,type Baseline,type Assignment} from './records'
import {checkInBook,enrollmentWrites} from './enrollment'

const safe=(input:Record<string,unknown>)=>{
 insist(Object.keys(input).every(k=>['name','segmentId','tenureField','pairs','windowDays','successMetric','intervention','operationKey'].includes(k)),'Unsupported experiment field. Pricing changes, service withholding and disadvantage are forbidden.')
 insist(input.intervention==='additional-check-in','Only an optional additional check-in is supported. Withholding contracted service or changing pricing is forbidden.')
 insist(input.successMetric==='healthy'||input.successMetric==='renewed','Choose healthy or renewed as the success metric before approval.')
}
export async function proposeExperiment(db:D1Database,actor:Actor,input:Record<string,unknown>){
 if(actor.kind==='person')requirePerson(actor)
 safe(input)
 const operationKey=text(input.operationKey,'Operation key',100),request=canonicalJson(input)
 const prior=await stmt(db,'SELECT id,request FROM buoy_experiments WHERE operation_key=?',operationKey).first<{id:string;request:string}>()
 if(prior){insist(prior.request===request,'Operation key belongs to another experiment.',409);return experimentReport(db,prior.id)}
 insist(Number.isInteger(input.pairs)&&Number(input.pairs)>=2&&Number(input.pairs)<=50,'Choose 2 to 50 matched pairs.')
 insist(Number.isInteger(input.windowDays)&&Number(input.windowDays)>=1&&Number(input.windowDays)<=365,'Choose 1 to 365 whole UTC days.')
 const image=await snapshot(db),on=now().slice(0,10),segmentId=text(input.segmentId,'Segment',100),segment=definitions(image.value).find(s=>s.id===segmentId)
 insist(segment,'Choose an existing segment.')
 const tenureField=text(input.tenureField,'Customer-since field',100)
 insist(image.value.custom.definitions.some(d=>'custom.'+d.key===tenureField&&d.type==='date'),'Customer tenure needs an existing typed customer-since date field.')
 const members=new Set(image.value.entries.filter(e=>e.segmentId===segmentId&&!e.exitedAt).map(e=>e.accountId))
 const candidates=evaluated(image.value,on).filter(a=>members.has(a.account.id)),groups=new Map<string,{accountId:string;baseline:Baseline}[]>(),excluded:{accountId:string;reason:string}[]=[]
 const decisions=(await db.prepare("SELECT DISTINCT account_id FROM buoy_decisions WHERE outcome='renewed'").all<{account_id:string}>()).results
 const disputed=new Set(decisionBook(image.value.renewals.decisions).conflicts.map(c=>c.accountId))
 for(const a of candidates){
  if(disputed.has(a.account.id)){
   excluded.push({accountId:a.account.id,reason:'Conflicting decisions. Review the original approvals before matching.'});continue
  }
  const v=a.values,since=v[tenureField],amount=v['revenue.arrMinor'],currency=v['revenue.currency'],reference=v['revenue.reference']
  if(typeof since!=='string'||since>on||typeof amount!=='number'||typeof currency!=='string'||typeof reference!=='string'||v['revenue.status']!=='active'||v['health.status']==='unknown'||v['health.status']==='healthy'||decisions.some(d=>d.account_id===a.account.id)){
   excluded.push({accountId:a.account.id,reason:'Missing baseline factor, already healthy or already renewed.'});continue
  }
  date(since,'Customer since')
  const b:Baseline={revision:a.account.revision,segmentId,health:String(v['health.status']),healthScore:typeof v['health.score']==='number'?v['health.score']:null,arrMinor:amount,currency,arrReference:reference,customerSince:since,tenureDays:(Date.parse(on)-Date.parse(since))/86400000,tenureField,asOf:on}
  const key=canonicalJson([b.segmentId,b.health,b.healthScore,b.arrMinor,b.currency,b.tenureDays]);groups.set(key,[...(groups.get(key)??[]),{accountId:a.account.id,baseline:b}])
 }
 const pairs:Assignment[]=[]
 // Randomize within exact strata before assigning one intervention and one holdout.
 // The persisted assignments, rather than a replayed random draw, are authoritative.
 for(const rows of groups.values()){
  const shuffled=rows.map(row=>({row,rank:crypto.randomUUID()})).sort((a,b)=>a.rank.localeCompare(b.rank)).map(r=>r.row)
  while(shuffled.length>=2&&pairs.length<Number(input.pairs)*2){const pairIndex=pairs.length/2;for(const cohort of ['enrolled','comparison'] as const)pairs.push({...shuffled.shift()!,pairIndex,cohort})}
 }
 insist(pairs.length===Number(input.pairs)*2,'Not enough comparable accounts. Exact segment, baseline health, native ARR currency and customer tenure matches are required.',409)
 const experimentId=id(),at=now(),document={name:text(input.name,'Experiment name',100),segmentId,segmentName:segment.name,tenureField,pairs:Number(input.pairs),windowDays:Number(input.windowDays),successMetric:input.successMetric,intervention:input.intervention,eligibleCount:candidates.length,excludedCount:excluded.length,unmatchedCount:candidates.length-excluded.length-pairs.length}
 const revision=actor.door?.consent?await signedRevision(actor,experimentId,document,segment,pairs,image.value):id()
 await db.batch([authority(db,actor,actor.kind==='person',actor.kind==='agent'?'experiment.prepare':undefined),fence(db,image),
 stmt(db,"INSERT INTO buoy_experiments(id,operation_key,request,document,revision,status,proposed_at,prepared_by) VALUES(?,?,?,?,?,'proposed',?,?)",experimentId,operationKey,request,JSON.stringify(document),revision,at,actor.door?`agent:${actor.door.agentId}:${actor.door.label} [person:${actor.id}]`:actor.kind+':'+actor.id),
 ...pairs.map(p=>stmt(db,'INSERT INTO buoy_experiment_accounts(experiment_id,account_id,pair_index,cohort,baseline) VALUES(?,?,?,?,?)',experimentId,p.accountId,p.pairIndex,p.cohort,JSON.stringify(p.baseline))),
 auditRecord(db,actor,'experiment.proposed','experiment:'+experimentId),stmt(db,'DELETE FROM buoy_assertions')])
 return experimentReport(db,experimentId)
}
export async function approveExperiment(env:Bindings,actor:Actor,key:string,input:Record<string,unknown>){
 const db=env.DB
 requirePerson(actor)
 insist(Object.keys(input).every(k=>['revision','reference'].includes(k)),'Approval accepts only the reviewed revision and leadership evidence.')
 const row=await get(db,key);insist(row.revision===input.revision,'Experiment changed. Review before approving.',409)
 const reference=text(input.reference,'Leadership approval evidence',1000)
 if(row.status==='approved')return experimentReport(db,key)
 const cohort=await subjects(db,key),d=JSON.parse(row.document),image=await snapshot(db),on=now().slice(0,10)
 insist(cohort.length===d.pairs*2,'A subject was erased. Prepare a new complete experiment.',409)
 for(const s of cohort){const b=JSON.parse(s.baseline) as Baseline,a=evaluated(image.value,on).find(a=>a.account.id===s.account_id);insist(a&&a.account.revision===b.revision&&a.values['health.status']===b.health&&(a.values['health.score']??null)===b.healthScore&&a.values['revenue.arrMinor']===b.arrMinor&&a.values['revenue.currency']===b.currency&&a.values[JSON.parse(row.document).tenureField]===b.customerSince&&image.value.entries.some(e=>e.segmentId===d.segmentId&&e.accountId===s.account_id&&!e.exitedAt),'Baseline evidence or segment membership changed. Prepare a new experiment.',409)}
 const at=new Date(),book=checkInBook(d.name,actor,at)
 const plans=[]
 for(const s of cohort.filter(s=>s.cohort==='enrolled'))plans.push({subject:s,plan:await enrollmentPlan(db,actor,book.id,{accountId:s.account_id,operationKey:'experiment:'+key},at,undefined,image,book)})
 await db.batch([authority(db,actor,true),fence(db,image),...enrollmentWrites(db,actor,row,cohort,book,plans,reference)])
 for(const {plan}of plans)await advance(env,plan.id)
 return experimentReport(db,key)
}
// Newcombe's difference of Wilson score intervals stays nonzero at extreme
// rates and is honest about uncertainty for small binary-outcome cohorts.
function wilson(successes:number,n:number){const z=1.959963984540054,p=successes/n,den=1+z*z/n,mid=(p+z*z/(2*n))/den,half=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/den;return [mid-half,mid+half]}
function estimate(report:Awaited<ReturnType<typeof outcomeReport>>){
 const a=report.enrolled,b=report.comparison
 if(!a.length||!b.length)return null
 if([...a,...b].some(s=>s.status==='disputed'))return {difference:null,interval:null,confidence:null,method:'Conflicting decisions prevent a binary comparison.',interventionN:a.length,holdoutN:b.length,report}
 const pa=report.rate,pb=report.comparisonRate,[la,ua]=wilson(a.filter(s=>s.status==='reached').length,a.length),[lb,ub]=wilson(b.filter(s=>s.status==='reached').length,b.length),difference=pa-pb
 return {difference,interval:[Math.max(-1,difference-Math.sqrt((pa-la)**2+(ub-pb)**2)),Math.min(1,difference+Math.sqrt((ua-pa)**2+(pb-lb)**2))],confidence:0.95,method:'Newcombe difference of Wilson score intervals',interventionN:a.length,holdoutN:b.length,report}
}
export async function experimentReport(db:D1Database,key:string){
 const row=await get(db,key),cohort=await subjects(db,key)
 return {id:row.id,revision:row.revision,status:row.status,...JSON.parse(row.document),proposedAt:row.proposed_at,preparedBy:row.prepared_by,approvedBy:row.approved_by,approvedAt:row.approved_at,approvalReference:row.approval_reference,playbookId:row.playbook_id,
 assignments:cohort.map(s=>({accountId:s.account_id,pairIndex:s.pair_index,cohort:s.cohort,baseline:JSON.parse(s.baseline),runId:s.run_id})),
 health:row.health_report_id?estimate(await outcomeReport(db,row.health_report_id)):null,renewal:row.renewal_report_id?estimate(await outcomeReport(db,row.renewal_report_id)):null,
 interpretation:'Observational matched comparison, not proof of causation or guaranteed retention. A health increase never proves retained revenue.',
 biases:['Only measured segment, baseline health, ARR and customer tenure are matched; unmeasured confounding and selection remain.','Recorded customer-since dates and confirmed ARR are operator evidence, not provider verification.','Small samples, incomplete observation windows, missing outcomes and contamination by other work can bias results.',
 'The descriptive 95 percent interval assumes independent binary observations; pair dependence and multiple comparisons are not adjusted.','Erasure removes subjects and evidence; surviving sample sizes and estimates can change.'],
 measurement:'First observed healthy evidence and new approved renewed decisions within the inclusive UTC window; task completion alone is not an outcome.'}
}
export const experimentsApi=new Hono<{Bindings:Bindings;Variables:{actor:Actor}}>()
experimentsApi.post('/api/buoy/experiments',async c=>c.json(await proposeExperiment(c.env.DB,c.get('actor'),await jsonBody(c.req.raw)),201))
experimentsApi.post('/api/buoy/experiments/:id/approve',async c=>c.json(await approveExperiment(c.env,c.get('actor'),c.req.param('id'),await jsonBody(c.req.raw))))
experimentsApi.get('/api/buoy/experiments/:id',async c=>{requirePerson(c.get('actor'));return c.json(await experimentReport(c.env.DB,c.req.param('id')))})
