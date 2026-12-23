import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {autonomousPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {pairedWorker} from './cohort-journey.mjs'
import {rpc,code} from './retention-fixture.mjs'

/** A company whose own rule names customer messages. That rule is the yes to the first one. */
export const mailAllowed=()=>({...autonomousPolicy(),rules:[...autonomousPolicy().rules,{id:'customer-mail',class:'external',do:'autonomous'}]})

// One installation with only its own mail service. The fake is the Business
// relay at the network edge: it refuses attachments, as the real one does.
// `outside` answers the relay's calls about stops, as a Business does at its managed address.
export async function outreachMail({show=()=>{},root,bindings={},policy=mailAllowed(),outside,...options}={}){
 const url='https://relay.example.test'+(outside?'/api/managed-mail/send':'/mail'),key=randomUUID()+randomUUID(),mails=[],notices=[]
 const relay={answer:()=>Response.json({messageId:'<m@relay.example.test>'},{status:202})},time={now:Date.now()}
 const mailRelay={url,...(outside?{outside:'https://relay.example.test/api/managed-mail/outside/'}:{}),async fetch(request){
  const body=await request.json()
  assert.equal(request.headers.get('authorization'),'Bearer '+key)
  if(request.url!==url)return outside(new URL(request.url).pathname.split('/').at(-1),body)
  assert.ok(!('attachments' in body))
  ;(body.to==='owner@example.test'?notices:mails).push(body)
  return relay.answer(body)
 }}
 const paired=await pairedWorker({...options,root,mailRelay,mailSink:true,clock:()=>time.now,initialPolicy:policy,
  bindings:()=>({MAIL_PROVIDER:'rer',MAIL_RELAY_URL:url,MAIL_API_KEY:key,...bindings})})
 const app={...paired,refresh:(document=policy,...rest)=>paired.refresh(document,...rest)}
 try{
  const {api}=app,owner=(await api('/state')).operator.id,day=n=>new Date(time.now+n*86400000).toISOString().slice(0,10)
  const ask=async(method,params,scope)=>rpc(app,await app.signed(scope),method,params)
  const tool=async(name,args,label=name)=>{
   const answer=await ask('tools/call',{name,arguments:args},'renewals.list outreach.send playbook.list playbook.enroll playbook.progress playbook.advance playbook.send')
   const result=code(answer)??answer.result.structuredContent
   show(label,args,code(answer)?answer.error??answer.result:result)
   return result
  }
  const read=async id=>JSON.parse((await ask('resources/read',{uri:'buoy://renewals/'+id},'renewals.list')).result.contents[0].text).outreach
  const cohort=async()=>(await tool('buoy.renewals.list',{cohort:{metric:'outreach',template:'check-in',from:day(0),to:day(1)}})).cohort
  const people=()=>api('/customer-people')
  const values=async(id,accountId,values)=>api('/customer-people/'+id+'/fields','PUT',{revision:(await people()).records.find(p=>p.id===id).revision,
   values,sourceAccountId:accountId,source:'Signed order'})
  await api('/customer-fields','POST',{key:'email',label:'Email address',type:'text'})
  await api('/customer-fields','POST',{key:'renewal_outreach',label:'Permitted renewal and template',type:'text'})
  // Staff record the customer, the term, its risk, the contact and permission.
  const customer=async(id,email=id+'@customer.example.test',ends=30,risk=true)=>{
   await api('/accounts','POST',{id,name:'Lab '+id,renewalDate:day(ends),noticeDays:7,renewalEvidence:'Signed order',billing:null,support:null})
   const {revision}=(await api('/state')).accounts.find(a=>a.id===id)
   await api('/accounts/'+id+'/contract','POST',{revision,contract:{currency:'USD',contractStart:day(ends-365),contractEnd:day(ends),
    lines:[{product:'Service',quantity:1,amountMinor:12000,frequency:'annual',entitlements:'One'}],source:{reference:'Signed order',confirmedOn:day(-335)}}})
   const row=(await api('/renewals')).records.find(r=>r.accountId===id)
   if(risk)await api('/renewals/'+row.id,'PUT',{revision:row.revision,stage:row.stage,ownerId:null,forecast:'at-risk',riskReasons:['Quiet since May']})
   const contact=await api('/customer-people','POST',{kind:'contact',name:'Ada '+id,accountIds:[id],source:'Signed order'})
   await values(contact.id,id,{email,renewal_outreach:row.id+':check-in'})
   return {id:row.id,contactId:contact.id,accountId:id}
  }
  // The agent copies only what the renewal resource tells it.
  const plan=async renewal=>{
   const {revision}=JSON.parse((await ask('resources/read',{uri:'buoy://renewals/'+renewal.id},'renewals.list')).result.contents[0].text)
   const outreach=await read(renewal.id)
   show('renewal resource outreach','buoy://renewals/'+renewal.id,outreach)
   const permission=outreach.permissions[0]??{contactRevision:'none',template:'check-in',templateRevision:'none'}
   return {renewalId:renewal.id,renewalRevision:revision,contactRevision:permission.contactRevision,template:permission.template,
    ...(permission.templateRevision?{templateRevision:permission.templateRevision}:{}),idempotency_key:randomUUID()}
  }
  const attempt=async(renewal,label)=>{
   const args=await plan(renewal)
   return {args,result:await tool('buoy.outreach.send',args,label)}
  }
  const link=body=>new URL(body.text.match(/https?:\/\/\S+\/outreach\/\S+/)[0]).pathname
  const press=(mail,body)=>app.dispatch(new Request(app.origin+link(mail),{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body}))
  const text={subject:'Your {{account.name}} renewal',body:'Hello {{contact.name}},\nyour term ends {{account.renewalDate}}. <b>How is it going?</b>\nLab Supply, 1 Quay Road'}
  const settings=extra=>api('/outreach','PUT',{renewals:true,playbooks:true,templates:{'check-in':text},...extra})
  return {app,api,owner,mails,notices,relay,time,ask,tool,read,cohort,people,values,customer,plan,attempt,link,press,text,settings}
 }catch(error){await app.close();throw error}
}
