import {canonicalJson} from '../modules/import-kit/src/d1/index.ts'
import {accountAudit,auditRecord} from './audit-records'
import {guard,id,insist,now,object,requirePerson,stmt,text,type Actor} from './core'
import {definition,fieldValue,type Definition} from './fields/model'
import {mayEditScopedAccount} from './roles/account-edit'
import {commercialFor,readableIds,roleAccess,roleFence,scopeFence,scopeImage} from './roles/access'

export const CUSTOM_OBJECT_FIELD_TYPES = ['text','number','currency','date','picklist','multi-select','boolean'] as const
type ObjectDefinition = {id:string;name:string;fields:Definition[]}
type DefinitionRow = {id:string;name:string;fields:string}
type RecordRow = {id:string;accountId:string;objectId:string;externalId:string;revision:number;document:string}
type Change = {key:string;oldValue:unknown;newValue:unknown}
type History = {revision:number;changes:Change[];actor:string;/** Null where the reader's profile does not cover amounts. */source:string|null;recordedAt:string}
type HistoryRow = Omit<History,'changes'> & {recordId:string;objectId:string;changes:string}
type ObjectRecord = Pick<RecordRow,'id'|'externalId'|'revision'> & {values:Record<string,unknown>;history:History[]}
export type AccountCustomObjects = {canEdit:boolean;objects:(ObjectDefinition & {records:ObjectRecord[]})[]}

const recordColumns = 'id,account_id AS accountId,object_id AS objectId,external_id AS externalId,revision,document'
const amount = (field:Definition) => field.type==='currency'
const unpack = (row:DefinitionRow):ObjectDefinition => ({...row,fields:JSON.parse(row.fields)})
const selectDefinitions = (db:D1Database) => db.prepare('SELECT id,name,fields FROM buoy_custom_objects ORDER BY name,id')

export async function customObjectDefinitions(db:D1Database,actor:Actor) {
 requirePerson(actor)
 const access=await roleAccess(db,actor)
 const [,rows]=await db.batch<DefinitionRow>([roleFence(db,actor,access),selectDefinitions(db),stmt(db,'DELETE FROM buoy_assertions')])
 return {objects:rows.results.map(unpack)}
}

export async function createCustomObject(db:D1Database,actor:Actor,input:Record<string,unknown>) {
 requirePerson(actor)
 insist(Object.keys(input).every(key=>['name','fields'].includes(key)),'Unsupported custom object property.')
 const name=text(input.name,'Object name',100)
 insist(Array.isArray(input.fields)&&input.fields.length>=1&&input.fields.length<=200,'Define 1–200 fields.')
 const fields=input.fields.map(value=>{
  const field=definition(object(value))
  insist((CUSTOM_OBJECT_FIELD_TYPES as readonly string[]).includes(field.type),'Choose a manual field type.')
  return field
 })
 insist(new Set(fields.map(field=>field.key)).size===fields.length,'Field keys must be unique within the object.')
 const access=await roleAccess(db,actor),objectId=id()
 await db.batch([
  roleFence(db,actor,access),
  stmt(db,'INSERT INTO buoy_custom_objects(id,name,fields) VALUES(?,?,?)',objectId,name,canonicalJson(fields)),
  auditRecord(db,actor,'custom-object.defined','custom-object:'+objectId),
  stmt(db,'DELETE FROM buoy_assertions'),
 ])
 return {id:objectId,name,fields}
}

async function accountAccess(db:D1Database,actor:Actor,accountId:string) {
 const [access,image]=await Promise.all([roleAccess(db,actor),scopeImage(db)])
 insist(readableIds(image.value,actor,access).includes(accountId),'Account not found.',404)
 const canEdit=access.restricted
  ?mayEditScopedAccount(image.value,actor,access,accountId)
  :['owner','admin'].includes(actor.role)
 // Amounts, and the words of the source that may name them, follow the commercial profile as on every other page.
 const money=commercialFor(access,actor,image.value.accounts.find(row=>row.id===accountId)!.ownerId)==='full'
 return {canEdit,money,fences:[roleFence(db,actor,access),scopeFence(db,image)]}
}

export async function accountCustomObjects(db:D1Database,actor:Actor,accountId:string):Promise<AccountCustomObjects> {
 const {canEdit,money,fences}=await accountAccess(db,actor,accountId)
 const results=await db.batch([
  ...fences,
  selectDefinitions(db),
  stmt(db,`SELECT ${recordColumns} FROM buoy_custom_object_records WHERE account_id=? ORDER BY object_id,external_id`,accountId),
  stmt(db,`SELECT h.record_id AS recordId,r.object_id AS objectId,h.revision,h.changes,h.actor,h.source,h.recorded_at AS recordedAt
   FROM buoy_custom_object_records r JOIN buoy_custom_object_history h ON h.record_id=r.id
   WHERE r.account_id=? ORDER BY h.record_id,h.revision DESC`,accountId),
  stmt(db,'DELETE FROM buoy_assertions'),
 ])
 const histories=new Map<string,History[]>(),records=new Map<string,ObjectRecord[]>()
 const definitions=(results[2].results as DefinitionRow[]).map(unpack),amounts=new Map(definitions.map(object=>[object.id,new Set(object.fields.filter(amount).map(field=>field.key))]))
 const shown=(objectId:string,key:string)=>money||!amounts.get(objectId)!.has(key)
 for(const {recordId,objectId,changes,...event} of results[4].results as HistoryRow[]){
  const history=histories.get(recordId)??[]
  history.push({...event,source:money?event.source:null,changes:(JSON.parse(changes) as Change[]).filter(change=>shown(objectId,change.key))})
  histories.set(recordId,history)
 }
 for(const {objectId,id,externalId,revision,document} of results[3].results as RecordRow[]){
  const rows=records.get(objectId)??[]
  rows.push({id,externalId,revision,values:Object.fromEntries(Object.entries(JSON.parse(document)).filter(([key])=>shown(objectId,key))),history:histories.get(id)??[]})
  records.set(objectId,rows)
 }
 return {canEdit,objects:definitions.map(object=>({...object,fields:object.fields.filter(field=>shown(object.id,field.key)),records:records.get(object.id)??[]}))}
}

export async function saveCustomObjectRecord(db:D1Database,actor:Actor,accountId:string,objectId:string,input:Record<string,unknown>) {
 const {canEdit,money,fences}=await accountAccess(db,actor,accountId)
 insist(canEdit,'This account is outside your current edit authority.',403)
 insist(Object.keys(input).every(key=>['externalId','values','source','revision'].includes(key)),'Unsupported custom object record property.')
 const externalId=text(input.externalId,'External ID',200),source=text(input.source,'Source reference',500)
 const values=object(input.values)
 const row=await stmt(db,'SELECT id,name,fields FROM buoy_custom_objects WHERE id=?',objectId).first<DefinitionRow>()
 insist(row,'Custom object not found.',404)
 const fields=new Map(unpack(row).fields.map(field=>[field.key,field]))
 const entries=Object.entries(values).map(([key,value])=>{
  const field=fields.get(key)
  insist(field,'Unknown custom object field: '+key+'.')
  insist(money||!amount(field),field.label+' is an amount, and your profile does not cover amounts on this account.',403)
  return [key,fieldValue(field,value)] as const
 })
 const current=await stmt(db,`SELECT ${recordColumns} FROM buoy_custom_object_records WHERE account_id=? AND object_id=? AND external_id=?`,accountId,objectId,externalId).first<RecordRow>()
 insist(input.revision===undefined||input.revision===current?.revision,'This record changed. Reload before saving.',409)
 const previous:Record<string,unknown>=current?JSON.parse(current.document):{}
 const next={...previous,...Object.fromEntries(entries)}
 const changes=entries.flatMap(([key,newValue])=>{
  const oldValue=Object.hasOwn(previous,key)?previous[key]:null
  return canonicalJson(oldValue)===canonicalJson(newValue)?[]:[{key,oldValue,newValue}]
 })
 const recordId=current?.id??id()
 const changed=!current||changes.length>0
 const revision=(current?.revision??0)+Number(changed)
 const statements=[
  ...fences,
  current
   ?guard(db,'EXISTS(SELECT 1 FROM buoy_custom_object_records WHERE id=? AND revision=?)',recordId,current.revision)
   :guard(db,'NOT EXISTS(SELECT 1 FROM buoy_custom_object_records WHERE account_id=? AND object_id=? AND external_id=?)',accountId,objectId,externalId),
 ]
 if(changed){
  const action=current?'custom-object.updated':'custom-object.created'
  statements.push(
   current
    ?stmt(db,'UPDATE buoy_custom_object_records SET revision=?,document=? WHERE id=?',revision,canonicalJson(next),recordId)
    :stmt(db,'INSERT INTO buoy_custom_object_records(id,object_id,account_id,external_id,revision,document) VALUES(?,?,?,?,?,?)',recordId,objectId,accountId,externalId,revision,canonicalJson(next)),
   stmt(db,'INSERT INTO buoy_custom_object_history(record_id,revision,changes,actor,source,recorded_at) VALUES(?,?,?,?,?,?)',recordId,revision,canonicalJson(changes),'person:'+actor.id,source,now()),
   ...accountAudit(db,actor,accountId,action),
  )
 }
 await db.batch([...statements,stmt(db,'DELETE FROM buoy_assertions')])
 return {id:recordId,externalId,revision}
}
