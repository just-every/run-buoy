// One installation that holds customer email for a yes, on a clock the test moves.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {rm} from 'node:fs/promises'
import {autonomousPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {outreachMail} from './outreach-mail-fixture.mjs'
import {reopenWorker} from './reopen-worker.mjs'
import {code,rpc} from './retention-fixture.mjs'

export const minute=60000,hour=60*minute,days=24*hour
const scopes='renewals.list outreach.send',owner='owner@example.test',name='buoy.outreach.send'
const mailPolicy=(rule={do:'approval',approver:['sponsor'],wait:'P30D'})=>({...autonomousPolicy(),
 rules:[{id:'all',class:'*',do:'autonomous'},{id:'mail',class:'external',...rule}]})

export async function heldWaitBench(labels,{root}={}){
 const secret=randomUUID()+randomUUID()
 const lab=await outreachMail({root,keepPersistence:true,bindings:{SESSION_SECRET:secret}})
 const {app,mails,notices,time,ask,customer,plan,settings}=lab,start=time.now
 const revoked={agents:[],consents:[]},renewals={}
 let running=app,session=app.cookie,signedIn=start
 const close=async()=>{await running.close();await rm(app.directory,{recursive:true,force:true})}
 const next=rule=>app.refresh(mailPolicy(rule),{revoked})
 try{
  // Terms that outlast the longest wait, so only the request itself can expire.
  for(const label of labels)renewals[label]=await customer(label,label+'@customer.example.test',90)
  await settings()
  await next()
 }catch(error){await close();throw error}

 const person=(path,init={})=>running.request(path,{...init,cookie:session})
 const view=async held=>(await (await person('/agents/api/approvals/'+held.id)).json()).approval
 const decide=async(held,verb='approve')=>{
  const {revision,summary_sha256}=await view(held)
  const body=await (await person('/agents/api/approvals/'+held.id+'/'+verb,{method:'POST',body:{revision,summary_sha256}})).json()
  return body.approval?.state??body.code
 }
 const hold=async(label,claims)=>{
  const args=await plan(renewals[label]),token=await app.signed(scopes,undefined,claims)
  const answer=await rpc(app,token,'tools/call',{name,arguments:args})
  assert.equal(code(answer),'approval_required')
  const held={args,token,id:answer.result._meta['com.runeditrun/error'].approval.id}
  return {...held,waits:Date.parse((await view(held)).expires_at)-time.now}
 }
 // The same idempotency key under a new bearer.
 const again=async held=>{
  const answer=await ask('tools/call',{name,arguments:held.args},scopes)
  if(code(answer)==='approval_required')assert.equal(answer.result._meta['com.runeditrun/error'].approval.id,held.id)
  return code(answer)??answer.result.structuredContent
 }
 const signIn=async()=>{
  assert.equal((await app.request('/auth/magic-link',{method:'POST',body:{email:owner}})).status,202)
  const message=notices.findLast(mail=>mail.html?.includes('/auth/confirm?token='))
  const link=new URL(message.html.match(/href="([^"]*\/auth\/confirm\?token=[^"]+)"/)[1].replaceAll('&amp;','&'))
  const response=await app.request('/auth/confirm',{method:'POST',body:{token:link.searchParams.get('token')}})
  assert.equal(response.status,303)
  session=response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ')
  signedIn=time.now
 }
 // Each jump is followed by the next policy Business signs, as in service.
 const at=async elapsed=>{
  time.now=start+elapsed
  if(time.now-signedIn>6*days)await signIn()
  await next()
 }
 // The same store starts again, with or without the Business trust.
 const stray=[]
 const restart=async bindings=>{
  await running.close()
  const restarted=await reopenWorker({root:root??process.cwd(),origin:app.origin,directory:app.directory,
   bindings:{...bindings,SESSION_SECRET:secret,MAIL_PROVIDER:'none'},outboundService:request=>{stray.push(request.url);return new Response(null,{status:500})}})
  running={request:restarted.request,close:()=>restarted.mf.dispose()}
  return restarted.mf
 }
 const unpair=()=>restart({})
 const pair=async()=>app.refresh(mailPolicy(),{revoked},await restart(app.trust))
 return {app,mails,stray,person,view,decide,hold,again,at,next,revoked,unpair,pair,close}
}
