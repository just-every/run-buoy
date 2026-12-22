import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {importClient} from './import-door-client.mjs'
import {code} from './retention-fixture.mjs'

const target=id=>'migration_'+createHash('sha256').update(JSON.stringify(['churnzero',id])).digest('hex').slice(0,40)
const columns={id:'ExternalId',name:'Name',renewalDate:'NextRenewalDate',noticeDays:'NoticeDays'}
/** Two customers moved in on this release, then read and edited by the previous one. */
export function movedCompany({cookie,day,permit}){
 const kept=target('A'),edited=target('B')
 const find=async(l,id)=>(await l.api('/state')).accounts.find(row=>row.id===id)
 const refused=async(l,args)=>{
  await l.autonomous()
  assert.equal(code(await l.call('buoy.outreach.send',{...args,idempotency_key:randomUUID()})),'native_conflict')
 }
 let asked,before,besides
 return {
  async arrive(l,request){
   const door=importClient((path,options)=>request(path,{...options,headers:{...options?.headers,'x-buoy-import-source':'churnzero'}}),cookie)
   const account=(Id,ExternalId)=>({Id,ExternalId,Name:'Moved '+ExternalId,NextRenewalDate:day(20)+'T00:00:00Z',NoticeDays:null,IsActive:true,TotalContractAmount:'1200.50'})
   const exportText=JSON.stringify({accounts:[account(1,'A'),account(2,'B')],
    Contact:[{Id:1,AccountId:2,FullName:'Maja',Email:'maja@moved.example',MarketingEmailUnsubscribed:true}],
    Task:[1,2].map(Id=>({Id,AccountId:Id,Subject:'Call Maja',DueDate:day(2),IsClosed:false}))})
   await door.apply(await door.plan({format:'buoy-migration-v1',source:'churnzero',dateOrder:'iso',exportText,originalSha256:createHash('sha256').update(exportText).digest('hex'),columns}))
   const arrived=await find(l,kept)
   assert.deepEqual([arrived.noticeDays,arrived.noticeDate,arrived.moveIn.openWork.length],[null,null,1])
   await l.api('/accounts/'+kept+'/contract','POST',{revision:arrived.revision,contract:{currency:'USD',contractStart:day(-345),contractEnd:day(20),
    lines:[{product:'Service',quantity:1,amountMinor:12000,frequency:'annual',entitlements:'One'}],source:{reference:'Signed order',confirmedOn:day(-345)}}})
   const renewal=(await l.api('/renewals')).records.find(row=>row.accountId===kept)
   await l.api('/renewals/'+renewal.id+'/paperwork','PUT',{revision:renewal.revision,item:'offer',value:{decision:'offer',amountMinor:12000,frequency:'annual',months:12},reference:'Same terms again'})
   asked=await permit(l.api,kept)
   // Her request came from the other customer. Here she has the same address.
   const people=await l.api('/customer-people'),person=people.records.find(row=>row.revision===asked.contactRevision)
   if(!people.definitions.some(row=>row.key==='email'))await l.api('/customer-fields','POST',{key:'email',label:'Email address',type:'text'})
   await l.api('/customer-people/'+person.id+'/fields','PUT',{revision:person.revision,values:{email:'Maja@moved.example',renewal_outreach:asked.renewalId+':check-in'},sourceAccountId:kept,source:'Account page'})
   asked.contactRevision=(await l.api('/customer-people')).records.find(row=>row.id===person.id).revision
   before=await find(l,kept)
   besides=(await find(l,edited)).moveIn
   assert.ok(besides)
   await refused(l,asked)
  },
  /** The previous release honours the stopped address, an unconfirmed notice
   * period and the records that came with the customer. */
  async previous(l){
   const read=await find(l,kept)
   assert.deepEqual([read.name,read.renewalDate,read.noticeDays,read.noticeDate,read.moveIn],[before.name,before.renewalDate,null,null,before.moveIn])
   await refused(l,asked)
   const {revision,name,renewalDate,renewalEvidence}=await find(l,edited),account={id:edited,name,renewalDate,renewalEvidence,billing:null,support:null,revision}
   await l.api('/accounts/'+edited,'PUT',{...account,noticeDays:30})
   // It does not show the owner's offer. Its own paperwork keeps it.
   const renewal=(await l.api('/renewals')).records.find(row=>row.id===asked.renewalId)
   await l.api('/renewals/'+renewal.id+'/paperwork','PUT',{revision:renewal.revision,item:'autoRenew',value:false,reference:'Signed order'})
  },
  async again(l){
   const read=await find(l,kept)
   assert.deepEqual([read.renewalDate,read.noticeDate,read.moveIn],[before.renewalDate,null,before.moveIn])
   await refused(l,asked)
   const saved=await find(l,edited)
   assert.deepEqual([saved.noticeDays,saved.moveIn],[30,besides])
   const {offer,paperwork}=(await l.api('/renewals')).records.find(row=>row.id===asked.renewalId)
   assert.deepEqual([offer.termMinor,paperwork.autoRenew.value],[12000,false])
  },
 }
}
