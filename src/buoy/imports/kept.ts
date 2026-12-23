import {canonicalJson} from '../../modules/import-kit/src/d1/index.ts'
import {stmt} from '../core'
import type {ReviewedRecord} from '../migrate/review'
import {KIND} from './source'
import type {ImportedAccount} from './validation'

const none='nothing',brief=(value:string)=>value.length>300?value.slice(0,299)+'…':value
const contacts=(account:ImportedAccount)=>(account.moveIn?.contacts??[])
 .map(({name,email,mail,surveys})=>name+(email?` <${email}>`:'')+(mail==='stopped'?', asked for no mail':'')+(surveys==='stopped'?', asked for no surveys':'')).sort().join('; ')||none
/** The facts of one customer that a person can compare by eye. */
const facts=(account:ImportedAccount):[string,string][]=>[
 ['name',account.name],['last day',account.renewalDate],
 ['notice',account.noticeDays===null?'not confirmed':`${account.noticeDays} days`],['evidence',account.renewalEvidence],
 ['colleague',account.moveIn?.owner?.email??none],['contact',contacts(account)],
 ['stated amount',[account.moveIn?.contract.amount,account.moveIn?.contract.currency].filter(Boolean).join(' ')||none],
 ['contract start',account.moveIn?.contract.startDate??none],
 ['earlier health score',account.moveIn?.healthScore??none],
 ['open work',account.moveIn?.openWork.map(work=>work.title+(work.dueDate?`, due ${work.dueDate}`:'')+(work.assignee?`, ${work.assignee}`:'')).join('; ')||none],
 ['playbook',account.moveIn?.playbooks.map(play=>`${play.name}, ${play.done.length} done, ${play.remaining.length} left`).join('; ')||none],
 ['note',account.moveIn?.notes.map(note=>note.text).join('; ')||none],
]
/** What the list above leaves out, only to tell whether it is the same. */
const rest=({moveIn,billing,support,subscription,migrationHealth,migrationJourneys}:ImportedAccount)=>canonicalJson([moveIn,billing,support,subscription,migrationHealth,migrationJourneys].map(part=>part??null))

/** A customer worked on here keeps what is here. This says what the later export has otherwise, by its own record. */
export async function keptDifferences(db:D1Database,conflicts:string[],records:ReviewedRecord[]):Promise<Map<string,string[]>>{
 const kept=new Set(conflicts),later=records.filter(record=>record.kind===KIND&&kept.has(JSON.stringify([record.kind,record.sourceId])))
  .map(({sourceId,payload})=>({sourceId,account:(payload as unknown as {account:ImportedAccount}).account}))
 if(!later.length)return new Map()
 const {results}=await stmt(db,'SELECT id,document FROM buoy_accounts WHERE id IN (SELECT value FROM json_each(?))',JSON.stringify(later.map(row=>row.account.id))).all<{id:string;document:string}>()
 const here=new Map(results.map(row=>[row.id,JSON.parse(row.document) as ImportedAccount]))
 return new Map(later.map(({sourceId,account})=>{
  const kept=here.get(account.id)
  if(!kept)return [sourceId,[]]
  const now=new Map(facts(kept)),differs=facts(account).flatMap(([name,value])=>now.get(name)===value?[]:[`${name}: ${brief(value)} (here: ${brief(now.get(name)!)})`])
  return [sourceId,differs.length||rest(kept)===rest(account)?differs:['a detail that is not compared here']]
 }))
}
