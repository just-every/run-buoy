import {COMMUNICATION_SQL,type CommunicationImage} from '../ai/communication-health'
import {BILLING_EVIDENCE_SQL,stripeValues,type StripeEvidence} from '../billing-evidence'
import {descendantIds} from '../fields/model'
import {RENEWAL_FIELDS_SQL,renewalRuleRecords,type RenewalImage} from '../renewals/fields'
import {surveyImageSql,parseSurveyImage} from '../surveys/snapshot'
import {surveyValues} from '../surveys/model'
import type {SurveyImage} from '../surveys/types'
import {revenueImageSql,parseRevenueImage} from '../revenue/snapshot'
import {revenueValues} from '../revenue/model'
import type {RevenueImage} from '../revenue/snapshot'
import type {ScorecardHealth} from '../scorecard-health'
import {CONSUMER_SNAPSHOT,CONSUMER_ADOPTION_SNAPSHOT} from '../adoption/consumers-image'
import {evaluateConsumers,type ConsumerRule} from '../adoption/consumers-model'
import {ADOPTION_SNAPSHOT,adoptionRuleValues,type AdoptionImage} from '../adoption/segment-inputs'
import {FIELD_SNAPSHOT} from '../fields'
import {evaluate,ruleValues,type Image as FieldImage} from '../fields/model'
import { PEOPLE_SNAPSHOT } from '../people/snapshot'
import type { PeopleImage } from '../people/snapshot'
import { evaluatePeople, personRuleValues } from '../people/model'
import { guard } from '../core'
import { health, noticeDate, type Account, type Sentiment } from '../health'
import { DEFAULT_STALENESS } from '../settings'
import { TIERS, includes, type Segment, type Values } from './rules'
// One SQL image fences every rule input and the previous membership intervals.
// The hosted D1 limit is 32 arguments per function, so append the remaining keys with json_set.
export const SNAPSHOT = `SELECT json_set(json_object(
 'communications',json((${COMMUNICATION_SQL})),
 'stripeBilling',json((${BILLING_EVIDENCE_SQL})),
 'hierarchyStaff',json((SELECT json_group_array(json_object('accountId',account_id,'accountExecutiveId',account_executive_id,'executiveSponsorId',executive_sponsor_id,'supportOwnerId',support_owner_id)) FROM(SELECT * FROM buoy_account_staff ORDER BY account_id))),
 'stakeholders',json((SELECT json_group_array(json_object('accountId',account_id,'personId',person_id,'role',role)) FROM(SELECT * FROM buoy_stakeholder_roles ORDER BY account_id,person_id,role))),
 'renewals',json(( ${RENEWAL_FIELDS_SQL} )),
 'surveys',json((${surveyImageSql()})),
 'revenue',json((${revenueImageSql()})),
 'scorecards',json((SELECT json_group_array(json_object('accountId',account_id,'score',json_extract(document,'$.score'),'band',json_extract(document,'$.band'),'bands',json(json_extract(document,'$.bands')),'configRevision',json_extract(document,'$.configRevision'),'calculatedAt',calculated_at,'versionId',version_id,'selectedSegment',json(json_extract(document,'$.selectedSegment')),'breakdown',json(json_extract(document,'$.breakdown')))) FROM (SELECT * FROM buoy_scorecard_results ORDER BY account_id))),
 'accounts',json((SELECT json_group_array(json_object('id',id,'document',document,'revision',revision,'createdAt',created_at)) FROM (SELECT * FROM buoy_accounts ORDER BY id))),
 'segments',json((SELECT json_group_array(json_object('id',id,'document',document,'revision',revision,'createdAt',created_at)) FROM (SELECT * FROM buoy_segments ORDER BY created_at,id))),
 'classifications',json((SELECT json_group_array(json_object('accountId',account_id,'tier',tier,'stage',stage,'tierManual',tier_manual,'stageManual',stage_manual)) FROM (SELECT * FROM buoy_classifications ORDER BY account_id))),
 'owners',json((SELECT json_group_array(json_object('accountId',account_id,'ownerId',owner_id)) FROM (SELECT * FROM buoy_account_owners ORDER BY account_id))),
 'territories',json((SELECT json_group_array(json_object('accountId',account_id,'territory',territory)) FROM (SELECT * FROM buoy_account_territories ORDER BY account_id))),
 'sentiments',json((SELECT json_group_array(json_object('accountId',account_id,'rating',rating,'reason',reason,'recordedBy',recorded_by,'recordedAt',recorded_at,'expiresOn',expires_on)) FROM (SELECT * FROM buoy_sentiments ORDER BY recorded_at,id))),
 'tasks',json((SELECT json_group_array(json_object('accountId',account_id,'completedAt',completed_at)) FROM (SELECT * FROM buoy_tasks ORDER BY id)))
 ),
 '$.entries',json((SELECT json_group_array(json_object('id',id,'segmentId',segment_id,'accountId',account_id,'enteredAt',entered_at,'exitedAt',exited_at,'proposalId',proposal_id)) FROM (SELECT * FROM buoy_segment_entries ORDER BY entered_at,id))),
 '$.adoption',json((SELECT CASE WHEN EXISTS(SELECT 1 FROM buoy_adoption_consumers WHERE json_extract(document,'$.enabled')=1 AND json_extract(document,'$.health')=1) THEN (${CONSUMER_ADOPTION_SNAPSHOT}) ELSE (${ADOPTION_SNAPSHOT}) END)),
 '$.consumers',json((${CONSUMER_SNAPSHOT})),
 '$.custom',json((${FIELD_SNAPSHOT})),
 '$.people',json((${PEOPLE_SNAPSHOT})),
 '$.tiers',(SELECT document FROM buoy_tiers WHERE singleton=1),
 '$.staleness',(SELECT value FROM buoy_settings WHERE key='staleness')
 ) AS snapshot`
interface Row {id:string;document:string;revision:string;createdAt:string}
interface Classification {accountId:string;tier:string|null;stage:string|null;tierManual:number;stageManual:number}
export interface Image {communications?:CommunicationImage;stripeBilling?:StripeEvidence[];hierarchyStaff:{accountId:string;accountExecutiveId:string|null;executiveSponsorId:string|null;supportOwnerId:string|null}[];stakeholders:{accountId:string;personId:string;role:string}[];renewals:RenewalImage;surveys:SurveyImage;revenue:RevenueImage;scorecards:ScorecardHealth[];consumers:ConsumerRule[];adoption:AdoptionImage;accounts:Row[];segments:Row[];classifications:Classification[];owners:{accountId:string;ownerId:string}[];territories:{accountId:string;territory:string}[];sentiments:(Sentiment&{accountId:string})[];tasks:{accountId:string;completedAt:string|null}[];entries:{id:string;segmentId:string;accountId:string;enteredAt:string;exitedAt:string|null;proposalId:string|null}[];staleness:string|null;tiers:string|null;custom:FieldImage;people:PeopleImage}

export const fence=(db:D1Database,image:{raw:string;sql:string})=>guard(db,`(${image.sql})=?`,image.raw)
export const tierNames=(image:Image):string[]=>image.tiers?JSON.parse(image.tiers):TIERS
export const definitions=(image:Image):Segment[]=>image.segments.map(row=>({...JSON.parse(row.document),id:row.id,revision:row.revision,createdAt:row.createdAt}))
export function accountValues(image:Image,on:string,aggregate=true) {
 const adoption=adoptionRuleValues(image.adoption),healthRules=image.consumers.filter(rule=>rule.health&&(aggregate||rule.scope!=='segment'))
 const revenue=new Map(parseRevenueImage(JSON.stringify(image.revenue),on).map(a=>[a.accountId,revenueValues(a.revenue)]))
 const surveys=new Map(parseSurveyImage(JSON.stringify(image.surveys),on).map(a=>[a.accountId,surveyValues(a)]))
 const custom=evaluate(image.custom),renewals=renewalRuleRecords(image.renewals)
 const people=evaluatePeople(image.people)
 const limits=image.staleness?JSON.parse(image.staleness):DEFAULT_STALENESS
 const rows=image.accounts.map(row=>{
  const a=JSON.parse(row.document) as Account,sentiment=image.sentiments.findLast(s=>s.accountId===a.id)??null,h=health(a,on,sentiment,limits,evaluateConsumers(healthRules,a.id,image.adoption,adoption),aggregate?image.scorecards.find(c=>c.accountId===a.id):undefined,image.stripeBilling?.find(r=>r.accountId===a.id),image.communications),classification=image.classifications.find(c=>c.accountId===a.id)
  const native=aggregate?health(a,on,sentiment,limits,evaluateConsumers(healthRules.filter(r=>r.scope!=='segment'),a.id,image.adoption,adoption),undefined,image.stripeBilling?.find(r=>r.accountId===a.id),image.communications):h
  const values:Values={...stripeValues(image.stripeBilling?.find(r=>r.accountId===a.id),on),...surveys.get(a.id),...revenue.get(a.id),'health.score':aggregate&&'score' in h?h.score as number|null:null,'health.recalculatedAt':aggregate?image.scorecards.find(c=>c.accountId===a.id)?.calculatedAt??null:null,'health.nativeStatus':native.status,'health.nativeReasons':native.reasons.join('\n'),...adoption.get(`account:${a.id}`),...ruleValues(image.custom.definitions,custom.find(c=>c.id===a.id)?.values??{}),id:a.id,name:a.name,renewalDate:a.renewalDate,noticeDays:a.noticeDays,renewalEvidence:a.renewalEvidence,revision:row.revision,createdAt:row.createdAt,ownerId:image.owners.find(o=>o.accountId===a.id)?.ownerId??null,territory:image.territories.find(o=>o.accountId===a.id)?.territory??null,tier:classification?.tierManual?classification.tier:null,stage:classification?.stageManual?classification.stage:null,'health.status':h.status,'health.reasons':h.reasons.join('\n'),openTasks:image.tasks.filter(t=>t.accountId===a.id&&!t.completedAt).length,completedTasks:image.tasks.filter(t=>t.accountId===a.id&&t.completedAt).length,daysToRenewal:(Date.parse(a.renewalDate)-Date.parse(on))/86400000,noticeDate:noticeDate(a)}
  for(const kind of ['billing','support'] as const)if(a[kind])for(const [key,v] of Object.entries(a[kind]!))if(typeof v!=='object')values[`${kind}.${key}`]=v
  if(a.billing)values['billing.balanceMinor']=a.billing.totalMinor-a.billing.creditsMinor-a.billing.allocatedMinor
  for(const e of h.evidence){values[`health.${e.kind}Missing`]=Number(e.missing);values[`health.${e.kind}Stale`]=Number(e.stale)}
  if(sentiment)for(const key of ['rating','reason','recordedBy','recordedAt','expiresOn'] as const)values[`sentiment.${key}`]=sentiment[key]
  const roles=(personId:string)=>{const selected=image.stakeholders.filter(s=>s.accountId===a.id&&s.personId===personId).map(s=>s.role);return {'stakeholder.roles':JSON.stringify(selected),...Object.fromEntries(['champion','executive-sponsor','economic-buyer','admin','billing-contact','end-user'].map(role=>['stakeholder.'+role,Number(selected.includes(role))]))}}
  const related={renewal:renewals.get(a.id)??[],contact:people.filter(person=>person.kind==='contact'&&person.accountIds.includes(a.id)).map(person=>({...personRuleValues(image.people.definitions,person),...roles(person.id),...adoption.get(`person:${person.id}`)})),user:people.filter(person=>person.kind==='user'&&person.accountIds.includes(a.id)).map(person=>({...personRuleValues(image.people.definitions,person),...roles(person.id),...adoption.get(`person:${person.id}`)}))}
  return {account:{...a,revision:row.revision},values,people:related,classification,assessment:h}
 })
 return rows.map(item=>{
  const accountId=item.account.id,descendants=descendantIds(image.custom,accountId),cohort=descendants.length?descendants.filter(id=>!image.custom.links?.some(l=>l.parentId===id)):[accountId],members=new Set([accountId,...descendants]),link=image.custom.links?.find(l=>l.accountId===accountId),staff=image.hierarchyStaff.find(s=>s.accountId===accountId),totals=new Map<string,bigint>();let complete=true
  for(const key of cohort){const values=revenue.get(key),amount=values?.['revenue.arrMinor'],currency=values?.['revenue.currency'];if(typeof amount!=='number'||typeof currency!=='string'){complete=false;continue}totals.set(currency,(totals.get(currency)??0n)+BigInt(amount))}
  const arrByCurrency=Object.fromEntries([...totals].sort(([a],[b])=>a.localeCompare(b)).map(([currency,amount])=>[currency,amount>BigInt(Number.MAX_SAFE_INTEGER)?null:Number(amount)]));if(Object.values(arrByCurrency).some(v=>v===null))complete=false
  const currencies=Object.keys(arrByCurrency),health=cohort.map(key=>rows.find(r=>r.account.id===key)!),band=['at-risk','unknown','watch','healthy'].find(b=>health.some(r=>r.assessment.status===b))??'unknown',scores=health.map(r=>r.values['health.score']),score=scores.length&&scores.every(s=>typeof s==='number')?scores.reduce<number>((sum,s)=>sum+Number(s),0)/scores.length:null
  return {...item,values:{...item.values,'hierarchy.parentId':link?.parentId??null,'hierarchy.kind':link?.kind??'account','hierarchy.childCount':image.custom.links?.filter(l=>l.parentId===accountId).length??0,'hierarchy.descendantCount':descendants.length,'hierarchy.userCount':image.people.records.filter(p=>p.kind==='user'&&p.accountIds.some(id=>members.has(id))).length,'hierarchy.arrByCurrency':JSON.stringify(arrByCurrency),'hierarchy.arrMinor':complete&&currencies.length===1?arrByCurrency[currencies[0]]:null,'hierarchy.currency':complete&&currencies.length===1?currencies[0]:null,'hierarchy.healthBand':band,'hierarchy.healthScore':score,'staff.accountExecutiveId':staff?.accountExecutiveId??null,'staff.executiveSponsorId':staff?.executiveSponsorId??null,'staff.supportOwnerId':staff?.supportOwnerId??null} as Values}
 })
}

export function evaluated(image:Image,on:string,aggregate=true) {
 const segments=definitions(image)
 return accountValues(image,on,aggregate).map(item=>{
  const tiers=segments.find(s=>s.tier&&includes(s,item.account.id,item.values,item.people)),stages=segments.find(s=>s.stage&&includes(s,item.account.id,item.values,item.people))
  const tier=item.classification?.tierManual?item.classification.tier:tiers?.tier??null,stage=item.classification?.stageManual?item.classification.stage:stages?.stage??null
  return {...item,tier,stage,values:{...item.values,tier,stage} as Values}
 })
}
export {snapshot} from './measurement'
