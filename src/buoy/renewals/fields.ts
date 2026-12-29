import {authority,guard,id,insist,now,object,requirePerson,stmt,text,type Actor} from '../core'
import {definition,evaluate,fieldValue,ordered,ruleFields,ruleValues,type Image} from '../fields/model'
import {auditRecord} from '../audit-records'
import {decisionBook,decisionSql,type DecisionImage} from './decisions'

export type RenewalImage=Image&{decisions:DecisionImage}

export const RENEWAL_BASE=['id','name','accountId','ownerId','renewalDate','noticeDeadline','expectedArrMinor','currency','stage','forecast','outcome','contractStart','sourceVersionId']
// Keep the decision query in FROM. Nesting it inside the JSON value
// exceeds D1's expression depth when a segment snapshot is fenced.
export const RENEWAL_FIELDS_SQL=`SELECT json_object(
 'decisions',json(d.image),
 'definitions',json((SELECT json_group_array(json(document)) FROM(SELECT document FROM buoy_renewal_fields ORDER BY key))),
 'accounts',json((SELECT json_group_array(json_object('id',r.id,'name',json_extract(r.document,'$.name'),'revision',r.revision,'document',r.document,'manual',json(COALESCE(v.document,'{}')),'previous',json(COALESCE(c.document,'{}')))) FROM(SELECT * FROM buoy_renewals ORDER BY id) r LEFT JOIN buoy_renewal_values v ON v.record_id=r.id LEFT JOIN buoy_renewal_results c ON c.record_id=r.id))) AS snapshot
 FROM (${decisionSql()} AS image) d`
// Formulas and segment conditions use the same result. Project a missing
// value without editing the source document or its revision.
function inputs(image:RenewalImage):Image{
 const {disputedIds}=decisionBook(image.decisions)
 if(!disputedIds.size)return image
 return {...image,accounts:image.accounts.map(row=>disputedIds.has(row.id)?
  {...row,document:JSON.stringify({...JSON.parse(row.document),outcome:null})}:row)}
}
export async function renewalFieldImage(db:D1Database){const row=await db.prepare(RENEWAL_FIELDS_SQL).first<{snapshot:string}>();insist(row,'Renewal fields unavailable.',503);return {raw:row.snapshot,value:inputs(JSON.parse(row.snapshot))}}
export const renewalFieldResults=(image:Image)=>evaluate(image,RENEWAL_BASE)
export function renewalRuleFields(image:Image):Record<string,'text'|'number'>{return Object.fromEntries(Object.entries({...Object.fromEntries(RENEWAL_BASE.map(k=>[k,k==='expectedArrMinor'?'number':'text'])),...ruleFields(image.definitions)}).map(([key,type])=>['records.renewal.'+key,type as 'text'|'number']))}
export function renewalRuleRecords(source:RenewalImage){
 const image=inputs(source)
 const rows=renewalFieldResults(image).map((r,index)=>{
  const doc=JSON.parse(image.accounts[index].document)
  return {...Object.fromEntries(RENEWAL_BASE.map(key=>[key,doc[key]??null])),id:r.id,accountId:doc.accountId as string,...ruleValues(image.definitions,r.values)}
 })
 const related=new Map<string,typeof rows>()
 for(const row of rows){
  const group=related.get(row.accountId)??[]
  group.push(row)
  related.set(row.accountId,group)
 }
 return related
}
export function renewalCalculationWrites(db:D1Database,image:Image,actor:string,source:string){
 const results=renewalFieldResults(image),stamp=now(),rows:unknown[]=[],history:unknown[]=[]
 for(const result of results){const before=image.accounts.find(a=>a.id===result.id)!.previous,changed=[...new Set([...Object.keys(before),...Object.keys(result.values)])].filter(k=>JSON.stringify(before[k]??null)!==JSON.stringify(result.values[k]??null));if(!changed.length)continue
  for(const key of changed)history.push({id:id(),recordId:result.id,key,oldValue:JSON.stringify(before[key]??null),newValue:JSON.stringify(result.values[key]??null)})
  rows.push({id:result.id,accountId:JSON.parse(image.accounts.find(a=>a.id===result.id)!.document).accountId,document:JSON.stringify(result.values),revision:id()})
 }
 if(!rows.length)return []
 const json=JSON.stringify(rows)
 return [stmt(db,"INSERT INTO buoy_renewal_history(id,record_id,field_key,old_value,new_value,actor,source,recorded_at) SELECT json_extract(value,'$.id'),json_extract(value,'$.recordId'),json_extract(value,'$.key'),json_extract(value,'$.oldValue'),json_extract(value,'$.newValue'),?,?,? FROM json_each(?)",actor,source,stamp,JSON.stringify(history)),stmt(db,"INSERT INTO buoy_renewal_results(record_id,document) SELECT json_extract(value,'$.id'),json_extract(value,'$.document') FROM json_each(?) WHERE true ON CONFLICT(record_id) DO UPDATE SET document=excluded.document",json),stmt(db,"UPDATE buoy_accounts SET revision=lower(hex(randomblob(16))) WHERE id IN(SELECT json_extract(value,'$.accountId') FROM json_each(?))",json),stmt(db,"UPDATE buoy_renewals SET revision=(SELECT json_extract(value,'$.revision') FROM json_each(?) WHERE json_extract(value,'$.id')=buoy_renewals.id) WHERE id IN(SELECT json_extract(value,'$.id') FROM json_each(?))",json,json)]
}
export async function refreshRenewalFields(db:D1Database,actor:Actor|string){
 const data=await renewalFieldImage(db),label=typeof actor==='string'?actor:`${actor.kind}:${actor.id}`,writes=renewalCalculationWrites(db,data.value,label,'Calculated from current renewal sources')
 if(writes.length)await db.batch([guard(db,`(${RENEWAL_FIELDS_SQL})=?`,data.raw),...writes,stmt(db,'DELETE FROM buoy_assertions')])
}
export async function renewalFieldsState(db:D1Database){
 const data=await renewalFieldImage(db),records=renewalFieldResults(data.value),history=(await db.prepare('SELECT record_id AS recordId,field_key AS key,old_value AS oldValue,new_value AS newValue,actor,source,recorded_at AS recordedAt FROM buoy_renewal_history ORDER BY recorded_at DESC,id').all<{recordId:string;key:string;oldValue:string;newValue:string;actor:string;source:string;recordedAt:string}>()).results
 return {definitions:data.value.definitions,records,history:history.map(r=>({...r,oldValue:JSON.parse(r.oldValue),newValue:JSON.parse(r.newValue)})),fields:renewalRuleFields(data.value)}
}
function withDefinition(data:Image,input:Record<string,unknown>){const d=definition(input),prior=data.definitions.find(v=>v.key===d.key);insist(prior||data.definitions.length<100,'At most 100 renewal fields are supported.');if(prior)insist(prior.type===d.type,'A field type cannot change; create another key.');const definitions=[...data.definitions.filter(v=>v.key!==d.key),d].sort((a,b)=>a.key.localeCompare(b.key));ordered(definitions,RENEWAL_BASE);for(const record of data.accounts)for(const[key,value]of Object.entries(record.manual)){const def=definitions.find(v=>v.key===key);insist(def,'Unknown renewal field.');fieldValue(def,value)}return {definition:d,image:{...data,definitions}}}
export async function previewRenewalField(db:D1Database,actor:Actor,input:Record<string,unknown>){
 requirePerson(actor);const data=await renewalFieldImage(db),next=withDefinition(data.value,input),records=renewalFieldResults(next.image),accountIds=[...new Set(next.image.accounts.map(r=>JSON.parse(r.document).accountId))];const accounts=(await db.prepare("SELECT id,json_extract(document,'$.name') AS name FROM buoy_accounts ORDER BY id").all<{id:string;name:string}>()).results.filter(a=>accountIds.includes(a.id));return {definition:next.definition,records:records.slice(0,10),accounts:accounts.slice(0,10).map(a=>({...a,records:records.filter(r=>JSON.parse(next.image.accounts.find(x=>x.id===r.id)!.document).accountId===a.id)})),totalRecords:records.length,totalAccounts:accounts.length,unsaved:true}
}
export async function saveRenewalField(db:D1Database,actor:Actor,input:Record<string,unknown>){
 requirePerson(actor);const data=await renewalFieldImage(db),next=withDefinition(data.value,input);await db.batch([authority(db,actor,true),guard(db,`(${RENEWAL_FIELDS_SQL})=?`,data.raw),stmt(db,'INSERT INTO buoy_renewal_fields(key,document,revision) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET document=excluded.document,revision=excluded.revision',next.definition.key,JSON.stringify(next.definition),id()),...renewalCalculationWrites(db,next.image,`person:${actor.id}`,'Renewal field definition '+next.definition.key),auditRecord(db,actor,'renewal.field-defined','renewal-field:'+next.definition.key),stmt(db,'DELETE FROM buoy_assertions')]);return {key:next.definition.key}
}
export async function saveRenewalValues(db:D1Database,actor:Actor,recordId:string,input:Record<string,unknown>){
 requirePerson(actor);insist(Object.keys(input).every(k=>['revision','values','source'].includes(k)),'Unsupported renewal field property.');const data=await renewalFieldImage(db),record=data.value.accounts.find(a=>a.id===recordId);insist(record,'Renewal not found.',404);insist(record.revision===input.revision,'Renewal changed. Reload before saving.',409);const raw=object(input.values),values:Record<string,unknown>={},source=text(input.source,'Field source reference',1000);for(const[key,value]of Object.entries(raw)){const d=data.value.definitions.find(v=>v.key===key);insist(d,'Unknown renewal field.');values[key]=fieldValue(d,value)}const next={...data.value,accounts:data.value.accounts.map(a=>a.id===recordId?{...a,manual:values}:a)};await db.batch([authority(db,actor,true),guard(db,`(${RENEWAL_FIELDS_SQL})=?`,data.raw),stmt(db,'INSERT INTO buoy_renewal_values(record_id,document) VALUES(?,?) ON CONFLICT(record_id) DO UPDATE SET document=excluded.document',recordId,JSON.stringify(values)),...renewalCalculationWrites(db,next,`person:${actor.id}`,source),auditRecord(db,actor,'renewal.fields-changed','renewal:'+recordId),stmt(db,'DELETE FROM buoy_assertions')]);return {id:recordId}
}
