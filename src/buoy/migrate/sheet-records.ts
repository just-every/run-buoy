import {addresses,addressKey,plainAddress} from './addresses'
import {sheetFields,type CarriedContact,type MoveInRecord} from './carried'
import {stated} from './churnzero-records'

type Row=Record<string,unknown>

export function sheetRecords(rows:Row[],columns:Record<string,unknown>){
 if(!sheetFields.some(field=>columns[field]))return null
 const cell=(row:Row,field:typeof sheetFields[number],limit=500)=>{
  const text=columns[field]?String(row[String(columns[field])]??'').replace(/[\u0000-\u001f\s]+/g,' ').trim():''
  if(text.length>limit)throw new Error(`${field} holds at most ${limit} characters.`)
  return text||null
 }
 const people=!!(columns.contactName||columns.contactEmail)
 // Without the column nobody can tell who asked for no mail.
 if(people&&!columns.askedForNoMail)throw new Error('Map askedForNoMail together with a contact, with true for everyone who asked for no mail. Otherwise such a request would be missed.')
 if(columns.askedForNoMail&&!people)throw new Error('Map contactName or contactEmail together with askedForNoMail.')
 const readable=rows.filter(row=>!row.__invalidRow)
 const stopped=(row:Row)=>people&&stated(row,String(columns.askedForNoMail))
 const has=(row:Row)=>!!(columns.contactName&&String(row[String(columns.contactName)]??'').trim()||columns.contactEmail&&String(row[String(columns.contactEmail)]??'').trim())
 // Read from every row, so a request survives a customer who does not arrive.
 const stops=[...new Set(readable.filter(stopped).flatMap(row=>addresses(row[String(columns.contactEmail)])).map(addressKey))]
 const count=people?readable.filter(has).length:0
 let brought=0
 return {
  stops,
  carry(row:Row,sourceId:string):MoveInRecord{
   const name=cell(row,'contactName'),written=cell(row,'contactEmail'),found=addresses(written),note=cell(row,'note',2000)
   if(written&&!found.length)throw new Error('contactEmail holds no email address. Leave it empty when there is none.')
   const mail=stopped(row)?'stopped' as const:'not-stopped' as const
   if(mail==='stopped'&&!name&&!written)throw new Error('This row asks for no mail but names no person or address.')
   const contacts:CarriedContact[]=name||written?[{id:sourceId,name:name??found[0],email:found.join(', ')||null,mail}]:[]
   const owner=cell(row,'ownerEmail'),email=owner&&plainAddress(owner)
   if(owner&&!email)throw new Error('ownerEmail must be the one email address your colleague signs in with.')
   return {source:'csv',sourceId,owner:email?{name:email,email}:null,healthScore:null,contract:{amount:cell(row,'contractAmount',100),currency:cell(row,'contractCurrency',40)?.toUpperCase()??null,startDate:null},
    contacts,openWork:[],notes:note?[{id:sourceId,on:null,text:note,sentiment:null}]:[],playbooks:[]}
  },
  /** Counted only once nothing can refuse the customer any more. */
  arrived(record:MoveInRecord){brought+=record.contacts.length},
  collection:()=>people?{name:'Contact',count,brought,reasons:count>brought?{'belongs to a customer that does not arrive; an address that asked for no mail stays stopped here':count-brought}:{} as Record<string,number>}:null,
 }
}
