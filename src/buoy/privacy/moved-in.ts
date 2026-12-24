import {stmt} from '../core'
import {addresses,nameKey} from '../migrate/addresses'
import type {CarriedContact} from '../migrate/carried'

/** The person as Buoy knows them: the name, the customers they belong to and every address given or recorded. */
export interface Subject {name:string;accounts:string[];emails:string[]}
interface Holder {id:string;accountId:string;document:string}

// The previous product's contact is a copy of the same person. It leaves with
// them, from the account and from every proposal that kept a copy of it. A
// contact under another name is somebody else, even at the same address.
export function movedInContacts(records:{accounts:Holder[];proposals:Holder[]},subject:Subject){
 const emails=new Set(subject.emails.flatMap(addresses))
 const theirs=(accountId:string,contact:CarriedContact)=>nameKey(accountId,contact.name)===nameKey(accountId,subject.name)&&
  (subject.accounts.includes(accountId)||addresses(contact.email).some(email=>emails.has(email)))
 const find=(holders:Holder[])=>holders.flatMap(({id,accountId,document})=>{
  const contacts:CarriedContact[]=JSON.parse(document).moveIn?.contacts??[]
  const at=contacts.flatMap((contact,index)=>theirs(accountId,contact)?[index]:[])
  return at.length?[{id,accountId,at,contacts:at.map(index=>contacts[index])}]:[]
 })
 const accounts=find(records.accounts),proposals=find(records.proposals)
 const without=(column:string)=>`json_set(${column},'$.moveIn.contacts',json((SELECT json_group_array(json(c.value)) FROM json_each(${column},'$.moveIn.contacts') c WHERE c.key NOT IN(SELECT value FROM json_each(?)))))`
 const gone=new Set([...accounts.flatMap(({id,at})=>at.map(index=>`account-source ${id} ${index}`)),...proposals.flatMap(({id,at})=>at.map(index=>`proposal-source ${id} ${index}`))])
 return {
  /** This text leaves with its contact, so nobody has to choose it. */
  covers:(kind:string,id:string,path:string)=>{const [field,list,index]=path.split('.');return field==='moveIn'&&list==='contacts'&&gone.has(`${kind} ${id} ${index}`)},
  contacts:accounts.flatMap(({accountId,contacts})=>contacts.map(contact=>({accountId,...contact}))),
  statements:(db:D1Database)=>[
   ...accounts.map(({id,at})=>stmt(db,`UPDATE buoy_accounts SET document=${without('document')},revision=lower(hex(randomblob(16))) WHERE id=?`,JSON.stringify(at),id)),
   ...proposals.map(({id,at})=>stmt(db,`UPDATE buoy_proposals SET snapshot=${without('snapshot')} WHERE id=?`,JSON.stringify(at),id))]}
}
