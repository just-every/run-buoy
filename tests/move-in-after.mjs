import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {plus} from '../fixtures/move-in/churnzero/company.mjs'
import {mailAllowed} from './outreach-mail-fixture.mjs'
import {code} from './retention-fixture.mjs'

const hash=email=>createHash('sha256').update('mail-address:'+email).digest('hex')
/** The second part of a split export, written with every habit that once lost something. */
function secondPart(today){
 const account=(Id,ExternalId,extra={})=>({Id,ExternalId,Name:'Second '+ExternalId,NextRenewalDate:plus(today,300)+'T00:00:00Z',IsActive:true,...extra})
 const contact=(Id,AccountId,Email,MarketingEmailUnsubscribed)=>({Id,AccountId,FullName:'Person '+Id,Email,MarketingEmailUnsubscribed})
 return {
  accounts:[account(1,'S-1',{TotalContractAmount:'500','Cf/Currency':'Euro'}),account(2,'S-2',{IsActive:'False'}),account(3,'S-3'),account(3,'S-4'),account(5,'S-5')],
  Contact:[contact(1,1,'Per <Per@second.example>; per2@second.example','true'),contact(2,1,'live@second.example',false),contact(3,2,'closed@second.example',true),contact(4,5,'five@second.example',null)],
  Task:[{Id:1,AccountId:1,Subject:'Call Per',DueDate:plus(today,14),IsClosed:false},{Id:2,AccountId:3,Subject:'Whose task?',DueDate:null,IsClosed:false}],
  Note:[{Id:1,AccountId:5,Content:'When was this?',NoteDate:'soon'}],
 }
}
/** What a real export does next: slips, a second part, an erasure and a changed mind. */
export async function afterTheMove({app,api,signIn,call,done,said,write,plan,ready,read,inspect,owner,target,truth,today,mails,permit,permission,columns}){
 // A call the door cannot read as it was meant is refused before anything is stored.
 const held=async()=>Promise.all(['ik_door_uploads','ik_door_plans'].map(table=>app.db.prepare('SELECT count(*) AS n FROM '+table).first('n')))
 const before=await held(),unflagged=structuredClone(ready())
 for(const row of unflagged.Contact)delete row.MarketingEmailUnsubscribed
 assert.equal(code(await plan(ready(),{timezone:'Europe/Berlin'})),'undeclared_arguments')
 assert.equal(code(await plan(ready(),{columns:{...columns,noticePeriod:'Cf/NoticeDays'}})),'invalid_arguments')
 assert.match(said(await plan(unflagged)).message,/must include MarketingEmailUnsubscribed/)
 assert.deepEqual(await held(),before)
 // Another id column would bring all 120 again.
 assert.match(said(await plan(ready(),{columns:{...columns,id:'Id'}})).message,/already here under another id/)
 assert.equal((await read()).waiting,null)

 const second=done(await plan(secondPart(today)))
 assert.equal(second.customers.new,1);assert.equal(second.customers.absentButKept,120)
 const reasons=second.rejected.records.map(row=>row.reason);assert.equal(reasons.length,4)
 for(const [index,reason] of [/closed in ChurnZero/,/same ChurnZero Id 3/,/same ChurnZero Id 3/,/NoteDate soon is not a calendar date/].entries())assert.match(reasons[index],reason)
 const carried=Object.fromEntries(second.carried.map(row=>[row.collection,row]))
 assert.deepEqual([carried.Contact.count,carried.Contact.brought,carried.Task.brought,carried.Note.brought],[4,2,1,0])
 assert.ok(!JSON.stringify(second).includes(hash('closed@second.example')),'A one-way record is not shown to the agent')
 await owner.apply(second)
 const {moveIn}=await inspect(target('S-1'))
 assert.equal(moveIn.openWork[0].dueDate,plus(today,14));assert.equal(moveIn.contract.currency,'EURO')
 assert.deepEqual(moveIn.contacts.map(row=>[row.email,row.mail]),[['per@second.example, per2@second.example','stopped'],['live@second.example','not-stopped']])
 assert.equal((await read()).accounts.length,121)
 // One record of who said stop, and it includes people whose account stayed behind.
 const kept=new Set((await app.db.prepare('SELECT address_hash FROM buoy_mail_optouts WHERE contact_id IS NULL').all()).results.map(row=>row.address_hash))
 for(const email of ['per@second.example','per2@second.example','closed@second.example','m.sorensen@advisor.example'])assert.ok(kept.has(hash(email)),email)
 assert.ok(!kept.has(hash('live@second.example')))

 // Erasing the customer who carried the request does not release the address elsewhere.
 const holder=truth[1],other=truth[4]
 assert.equal((await app.request('/api/buoy/accounts/'+target(holder.externalId),{method:'DELETE',cookie:app.cookie,body:{confirmation:holder.name}})).status,200)
 const renewal=await permit(other,'Maja','m.sorensen@advisor.example')
 assert.match((await permission(renewal)).blocked,/asked for no more/)
 assert.equal(code(await (await permission(renewal)).send()),'native_conflict')
 // The rest can still be read, and the agent learns why a later export cannot follow.
 const left=await read()
 assert.equal(left.accounts.length,120);assert.equal(left.applied.unchangedSinceImport,null)
 assert.match(said(await plan(ready())).message,/erased here/)
 const without=ready();without.accounts=without.accounts.filter(row=>row.ExternalId!==holder.externalId);without.Contact=without.Contact.filter(row=>row.AccountId!==40002)
 assert.match(said(await plan(without)).message,/can no longer be compared/)

 // Maja changes her mind. Only the owner can record that.
 const lift=(cookie,body={email:'M.Sorensen@advisor.example',confirmed:true})=>app.request('/api/buoy/outreach/lift',{method:'POST',cookie,body})
 assert.equal((await lift(await signIn('tomas@nordlicht.example'))).status,403)
 assert.equal((await lift(app.cookie,{email:'M.Sorensen@advisor.example',confirmed:false})).status,400)
 assert.deepEqual(await (await lift(app.cookie)).json(),{lifted:true,optedOutHere:false})
 assert.equal((await lift(app.cookie)).status,404)
 const free=await permission(renewal)
 assert.equal(free.blocked,null)
 // The company's own rule names customer messages, so the first one needs no other yes.
 await app.refresh(mailAllowed())
 assert.equal(done(await free.send()).status,'accepted')
 assert.equal(mails.filter(mail=>mail.to.includes('m.sorensen@advisor.example')).length,1)
}
