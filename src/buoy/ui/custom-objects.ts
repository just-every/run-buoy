import {CUSTOM_OBJECT_FIELD_TYPES,type AccountCustomObjects} from '../custom-objects'
import type {Definition} from '../fields/model'
import {button,disclosure,escape,field,form,hidden,pathId,section,textarea,valueOf} from './html'
import type {Fields} from './types'

type CustomObject = AccountCustomObjects['objects'][number]
type CustomRecord = CustomObject['records'][number]
const template = [
 {key:'environment',label:'Environment',type:'picklist',options:['Production','Staging','Development']},
 {key:'active_seats',label:'Active seats',type:'number'},
 {key:'last_deploy',label:'Last deploy date',type:'date'},
]

export function customObjectSettings(objects:Pick<CustomObject,'id'|'name'|'fields'>[],draft?:Fields) {
 const values=draft?.action==='custom-object-definition'?draft:undefined
 return section('Account custom objects',
  '<p>Each definition adds a section to accounts. Buoy links each record to the account where it is saved.</p>'+
  (objects.length?'<ul class="records">'+objects.map(object=>`<li class="record"><h3>${escape(object.name)}</h3><ul>${object.fields.map(field=>`<li>${escape(field.label)} (${escape(field.type)})</li>`).join('')}</ul></li>`).join('')+'</ul>':'')+
  disclosure('Define a custom object','Start with Product Instance or specify your own typed fields.',
   form('custom-object-definition','/app/fields#custom-object-settings',
    hidden('action','custom-object-definition')+field('name','Object name',valueOf(values,'name','Product Instance'),'text',true,'maxlength="100"')+
    `<p>Give each field a unique lowercase <code>key</code>, a <code>label</code> and a <code>type</code>. Choose ${CUSTOM_OBJECT_FIELD_TYPES.join(', ')}. Include an <code>options</code> array for choice fields.</p>`+
    textarea('fields','Typed fields (JSON array)',valueOf(values,'fields',JSON.stringify(template,null,2)),true,'spellcheck="false"')+
    button('Create custom object')), 'define-custom-object',!!values),
  'custom-object-settings')
}

const storedValue = (values:CustomRecord['values']|undefined,key:string) => values&&Object.hasOwn(values,key)?values[key]:undefined
const valueName = (key:string) => 'value:'+key
function valueControl(def:Definition,current:unknown,draft?:Fields) {
 const name=valueName(def.key),value=valueOf(draft,name,current??'')
 const choices=def.type==='boolean'?['true','false']:def.options??[]
 if(def.type==='picklist'||def.type==='boolean'){
  return `<label>${escape(def.label)}<select name="${escape(name)}"><option value="">Not recorded</option>${choices.map(choice=>`<option value="${escape(choice)}"${String(value)===choice?' selected':''}>${escape(def.type==='boolean'?(choice==='true'?'Yes':'No'):choice)}</option>`).join('')}</select></label>`
 }
 if(def.type==='multi-select'){
  const selected=Array.isArray(current)?current:[]
  return `<fieldset><legend>${escape(def.label)}</legend>${choices.map((choice,index)=>{
   const option=name+':'+index
   const checked=draft?draft[option]==='on':selected.includes(choice)
   return `<label><input type="checkbox" name="${escape(option)}"${checked?' checked':''}> ${escape(choice)}</label>`
  }).join('')}</fieldset>`
 }
 if(def.type==='currency'){
  const money=current as {currency?:string;amountMinor?:number}|null|undefined
  return field(name+':currency',def.label+' currency code',valueOf(draft,name+':currency',money?.currency??''),'text',false,'maxlength="3"')+
   field(name+':amount',def.label+' amount in minor units',valueOf(draft,name+':amount',money?.amountMinor??''),'number',false,'min="0" step="1"')
 }
 if(def.type==='text')return textarea(name,def.label,value,false,'maxlength="4000"')
 return field(name,def.label,value,def.type,false,def.type==='number'?'step="any"':'')
}

export function customRecordValues(definitions:Definition[],fields:Fields,current?:Record<string,unknown>) {
 return Object.fromEntries(definitions.flatMap(def=>{
  const name=valueName(def.key),raw=fields[name]??''
  let value:unknown=raw||(def.type==='text'&&current?.[def.key]===''?'':null)
  if(def.type==='multi-select'){
   const chosen=def.options?.filter((_,index)=>fields[name+':'+index]==='on')??[]
   value=chosen.length||Array.isArray(current?.[def.key])?chosen:null
  }else if(def.type==='currency'){
   const currency=fields[name+':currency']??'',amount=fields[name+':amount']??''
   value=currency||amount?{currency,amountMinor:amount===''?null:Number(amount)}:null
  }else if(raw&&def.type==='number')value=Number.isFinite(Number(raw))?Number(raw):raw
  else if(raw&&def.type==='boolean')value=raw==='true'?true:raw==='false'?false:raw
  // An add-by-ID form leaves existing fields intact when it omits a value.
  return value!==null||fields.revision?[[def.key,value]]:[]
 }))
}

export const customRecordFormId = (objectId:string,recordId?:string) => 'custom-object-save-'+(recordId||objectId)
function recordForm(accountId:string,object:CustomObject,draft?:Fields,record?:CustomRecord) {
 const values=draft?.action==='custom-object-save'&&draft.objectId===object.id&&(draft.recordId||undefined)===record?.id?draft:undefined
 const formId=customRecordFormId(object.id,record?.id)
 const externalId=record
  ?hidden('externalId',record.externalId)+hidden('recordId',record.id)+hidden('revision',valueOf(values,'revision',record.revision))
  :field('externalId','External ID',valueOf(values,'externalId'),'text',true,'maxlength="200"')
 return disclosure(record?'Edit '+record.externalId:'Add '+object.name,
  record?'Update values and record the source.':'Use the same external ID to update a record on this account.',
  form(formId,'/app/accounts/'+pathId(accountId)+'#custom-objects',
   hidden('action','custom-object-save')+hidden('objectId',object.id)+externalId+
   object.fields.map(def=>valueControl(def,storedValue(record?.values,def.key),values)).join('')+
   field('source','Source reference',valueOf(values,'source'),'text',true,'maxlength="500"')+
   button(record?'Save changes':'Save record')),formId+'-panel',!!values)
}

const showValue=(value:unknown) => value===null||value===undefined?'Not recorded':escape(typeof value==='object'?JSON.stringify(value):value)
function recordHistory(object:CustomObject,record:CustomRecord) {
 const labels=new Map(object.fields.map(field=>[field.key,field.label]))
 return disclosure('Field history','Recorded changes, newest first.',
  '<ol class="journal">'+record.history.map(event=>`<li class="record"><p>${event.revision===1?'Created':'Updated'} · <time datetime="${escape(event.recordedAt)}">${escape(event.recordedAt)}</time> · ${escape(event.actor)}</p><p>${event.source===null?'The source is shown to profiles that cover amounts.':'Source reference: '+escape(event.source)}</p>`+
   (event.changes.length?'<dl>'+event.changes.map(change=>`<dt>${escape(labels.get(change.key)??change.key)}</dt><dd>Previous: ${showValue(change.oldValue)} · New: ${showValue(change.newValue)}</dd>`).join('')+'</dl>':'')+'</li>').join('')+'</ol>',
  'custom-object-history-'+record.id)
}

export function customObjectPanel(accountId:string,data:AccountCustomObjects,manage:boolean,draft?:Fields) {
 const settingsLink=manage?'<p><a href="/app/fields#custom-object-settings">Manage custom object definitions</a></p>':''
 return section('Custom objects',settingsLink+(data.objects.length?data.objects.map(object=>
  `<section aria-labelledby="custom-object-${escape(object.id)}"><h3 id="custom-object-${escape(object.id)}">${escape(object.name)}</h3>`+
  (object.records.length?'<ul class="records">'+object.records.map(record=>
   `<li class="record" id="custom-object-record-${escape(record.id)}"><h4>${escape(record.externalId)}</h4><dl>`+
   object.fields.map(def=>`<dt>${escape(def.label)}</dt><dd>${showValue(storedValue(record.values,def.key))}</dd>`).join('')+'</dl>'+
   (data.canEdit?recordForm(accountId,object,draft,record):'')+recordHistory(object,record)+'</li>').join('')+'</ul>':'<p>No records on this account.</p>')+
  (data.canEdit?recordForm(accountId,object,draft):'')+'</section>').join(''):'<p>No custom object definitions yet.</p>'),'custom-objects')
}
