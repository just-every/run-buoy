// The first message an agent wants to send a customer waits for the owner, who reads the exact words.
// The test takes the agent's part through the signed door, the owner's in their session, and the Business's signed reads.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {autonomousPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'
import {code} from './retention-fixture.mjs'
import {mailAllowed,outreachMail} from './outreach-mail-fixture.mjs'

const name='buoy.outreach.send',kind='buoy.outreach.mail',scope='renewals.list outreach.send'
/** The rule most companies have. It names no customer messages. */
const open=(rule={do:'autonomous'})=>({...autonomousPolicy(),rules:[{id:'all',class:'*',...rule}],reviewers:['sponsor']})

export async function firstSendJourney({show=()=>{},root}={}){
 const lab=await outreachMail({root,policy:open()}),{app,mails,relay,ask,customer,plan,settings}=lab
 const send=async args=>{
  const answer=await ask('tools/call',{name,arguments:args},scope),error=answer.result?._meta?.['com.runeditrun/error']
  show('agent sends',{code:code(answer)??null,result:answer.result?.structuredContent??null,receipt:answer.result?._meta?.['com.runeditrun/receipt'],error,text:answer.result?.content?.[0]?.text})
  return {code:code(answer),error,result:answer.result?.structuredContent,receipt:answer.result?._meta?.['com.runeditrun/receipt']}
 }
 const owner=async(path,body)=>{
  const response=await app.request('/agents/api/'+path,{method:body?'POST':'GET',cookie:app.cookie,body})
  return {status:response.status,...await response.json()}
 }
 const notice=async()=>{
  const {tools}=(await ask('tools/list',{},scope)).result,found=tools.find(tool=>tool.name===name)._meta['com.runeditrun/standing']
  return found.find(item=>item.surface===kind).yes
 }
 /** A new customer, and the agent's first try at writing to them. */
 const hold=async id=>{
  const args=await plan(await customer(id)),count=mails.length,held=await send(args)
  assert.equal(held.code,'approval_required',id)
  assert.equal(mails.length,count,'Nothing leaves before the yes')
  const {tool,arguments:request}=held.error.business_request
  assert.equal(tool,'native_approval.reference')
  const path='approvals/'+request.id
  const today=()=>app.pull('native-approval-read',{manager:request.actor,approval:request.id,decision:request.decision})
  const answer=async(verb,extra)=>{
   const {approval:{revision,summary_sha256}}=await owner(path)
   return owner(path+'/'+verb,{revision,summary_sha256,...extra})
  }
  return {args,id:request.id,today,view:async()=>(await owner(path)).approval,no:reason=>answer('reject',{reason}),yes:yes=>answer('approve',{yes})}
 }
 const goes=async id=>{
  const args=await plan(await customer(id)),count=mails.length,sent=await send(args)
  assert.equal(sent.result?.status,'accepted',id+' '+sent.code)
  assert.equal(mails.length,count+1)
  return {args,...sent}
 }
 const standing=async()=>(await owner('standing')).standing.filter(row=>!row.revoked_at)
 const today=async()=>(await app.pull('standing-approvals-read')).standing.map(row=>row.surface)
 const takeBack=async()=>{
  const [row]=await standing()
  assert.ok((await owner('standing/'+row.id+'/take-back',{})).standing.revoked_at)
 }
 try{
  await settings()
  assert.equal(await notice(),'needed','The agent can tell before it calls')

  // The owner's Today shows whom it is for and every word. A No sends nothing and gives its reason.
  const first=await hold('first'),{state,standing:offered,ask:shown}=await first.today()
  show('the owner’s Today',shown)
  assert.deepEqual([state,offered,shown.title,shown.subject,shown.to],['pending',true,'Send a renewal check-in','Ada first at Lab first',['first@customer.example.test']])
  assert.match(shown.allows,/^Agents may send the renewal check-in and review texts you approved/)
  assert.equal((await first.no('They call us on Monday.')).approval.state,'rejected')
  const told=await send(first.args)
  assert.deepEqual([told.code,told.error.reason,(await first.today()).state],['approval_rejected','They call us on Monday.','rejected'])
  assert.equal(mails.length,0)

  // A lasting yes, pressed twice, sends the words that were shown, once.
  const second=await hold('second'),words=(await second.today()).ask.text
  await Promise.all([second.yes('standing'),second.yes('standing')])
  assert.equal((await second.view()).state,'executed')
  assert.equal(mails.length,1)
  assert.equal('Subject: '+mails[0].subject+'\n\n'+mails[0].text.replace(/https?:\/\/\S+/,'[a private link, made when this message is sent]'),words)
  const receipt=await send(second.args)
  assert.deepEqual([receipt.result.status,receipt.receipt.yes,mails.length],['accepted','standing',1])
  assert.equal((await second.today()).state,'executed')
  assert.doesNotMatch(JSON.stringify(await second.view()),/second@customer|Ada second/,'A decided request keeps no words and no address')

  // Later ones go without asking, until the owner takes the yes back.
  assert.deepEqual([await notice(),await today()],['standing',[kind]])
  assert.equal((await goes('third')).receipt.yes,'standing')
  await takeBack()
  assert.deepEqual([await notice(),await today()],['needed',[]])

  // A yes to this one only leaves nothing standing.
  const once=await hold('once')
  assert.equal((await once.yes('once')).approval.state,'executed')
  assert.equal((await send(once.args)).receipt.yes,'once')
  assert.deepEqual(await standing(),[])

  // A refusal by the mail service ends the lasting yes it began with. A used-up sending limit keeps it.
  const refused=await hold('refused')
  relay.answer=()=>Response.json({},{status:403})
  assert.equal((await refused.yes('standing')).approval.state,'refused')
  const why=await send(refused.args)
  assert.deepEqual([why.code,why.error.reason],['message_refused','provider_rejected'])
  assert.deepEqual(await standing(),[])
  const limited=await hold('limited')
  relay.answer=()=>Response.json({},{status:429})
  assert.equal((await limited.yes('standing')).approval.state,'executed')
  assert.match((await send(limited.args)).result.next,/limit is used up for now/)
  relay.answer=()=>Response.json({messageId:'<m@relay.example.test>'},{status:202})
  const later=await send({...limited.args,idempotency_key:randomUUID()})
  assert.deepEqual([later.result?.status,later.receipt?.yes],['accepted','standing'])
  // Taken by the mail service, but not saved: that is no refusal, for the owner or the agent.
  await takeBack()
  const taken=await hold('taken')
  await app.db.prepare("CREATE TRIGGER unsaved BEFORE UPDATE OF status ON buoy_outreach BEGIN SELECT RAISE(ABORT,'not saved'); END").run()
  assert.equal((await taken.yes('standing')).approval.state,'uncertain')
  await app.db.prepare('DROP TRIGGER unsaved').run()
  assert.equal((await send(taken.args)).code,'approval_uncertain')
  assert.equal((await send({...taken.args,idempotency_key:randomUUID()})).result,undefined)
  assert.deepEqual([mails.filter(m=>m.to==='taken@customer.example.test').length,await today()],[1,[kind]])

  // Company policy still decides: a person each time, or a limit a day.
  await app.refresh({...open(),rules:[...open().rules,{id:'mail',class:'external',do:'approval',approver:['role:owner'],wait:'P30D'}]})
  assert.equal(await notice(),'each_time')
  const each=await hold('each')
  assert.equal((await each.today()).standing,false)
  assert.equal((await each.yes()).approval.state,'executed')
  await app.refresh({...open(),rules:[{id:'some',class:'external',do:'autonomous',seed:'buoy',max_per_day:1},{id:'over',class:'external',do:'blocked'},...open().rules]})
  const count=mails.length
  assert.equal((await send(await plan(await customer('over')))).code,'policy_blocked')
  assert.equal(mails.length,count,'A lasting yes does not lift a daily limit')

  // An owner's rule that names customer messages is the yes already.
  await app.refresh(mailAllowed())
  assert.deepEqual([await notice(),await today()],['not_needed',[]])
  assert.equal((await goes('named')).receipt?.yes,undefined)
  await app.refresh()
  await takeBack()

  // Changed words end a waiting request. Stop ends it too, and holds what the lasting yes would let go.
  const changed=await hold('changed')
  await settings({templates:{'check-in':{...lab.text,subject:'Another subject'}}})
  assert.equal((await changed.today()).status,404)
  assert.equal((await changed.yes('standing')).approval.state,'refused')
  // The agent hears what to read again. The old words never leave, and the new ones need a yes of their own.
  const unsent=mails.length,outdated=await ask('tools/call',{name,arguments:changed.args},scope)
  assert.equal(code(outdated),'native_conflict')
  assert.match(outdated.result.content[0].text,/Read the renewal resource again and pass its current templateRevision/)
  assert.equal(mails.length,unsent)
  const stopped=await hold('stopped'),total=mails.length
  await app.request('/api/buoy/agents/settings',{method:'PUT',cookie:app.cookie,body:{disabled:true}})
  assert.equal((await stopped.today()).status,404)
  await stopped.yes('standing')
  assert.equal((await send(second.args)).code,'agents_paused')
  await app.request('/api/buoy/agents/settings',{method:'PUT',cookie:app.cookie,body:{disabled:false}})
  await stopped.yes('standing')
  assert.deepEqual([mails.length,await standing()],[total,[]])
  return {mails}
 }finally{await app.close()}
}
if(process.argv[2]==='--show')await firstSendJourney({show:(title,value)=>console.log('\n## '+title+'\n'+JSON.stringify(value,null,1))})
