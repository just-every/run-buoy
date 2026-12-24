import type {Bindings} from '../../auth.server'
import {rejectedResponse} from '../../base/rejected-response'
import {digest} from '../access'
import {id,insist,now,Problem,stmt} from '../core'
import {document} from '../surveys/page'
import {escape} from '../ui/html'
import {messageOf} from './joined'
import {respond} from './receiver'
import {askAgain} from './requests'

const path=/^\/outreach\/([a-f0-9-]{72})$/
const gone='This link is no longer in use. Reply to the sender instead.'

// One-click requests (RFC 8058) and the page's own forms carry one known pair.
async function choice(request:Request){
 const reader=request.body?.getReader(),decoder=new TextDecoder()
 let raw=''
 while(reader){
  const {done,value}=await reader.read()
  if(done)break
  raw+=decoder.decode(value,{stream:true})
  if(raw.length>1000){void reader.cancel();throw new Problem(413,'This form is too large.')}
 }
 if(raw==='response=replied')return 'replied'
 insist(raw==='response=stop'||/List-Unsubscribe[\s\S]*One-Click/i.test(raw),'Choose one of the answers.')
 return 'stop'
}

/** The customer's own answer. The link is the authority, and opening it changes nothing. */
export async function outreachReplyPage(request:Request,env:Bindings){
 const url=new URL(request.url),method=request.method
 if(!url.pathname.startsWith('/outreach/'))return null
 const render=async(title:string,body:string,status=200)=>rejectedResponse(request,await document(env,title,body,status,method))
 try{
  const match=path.exec(url.pathname)
  insist(match&&url.origin===env.AUTH_ORIGIN,gone,404)
  insist(['GET','HEAD','POST'].includes(method),'Choose an allowed request method.',405)
  const hash=await digest(match[1])
  const row=await stmt(env.DB,`SELECT s.*,EXISTS(SELECT 1 FROM buoy_contact_answers x WHERE x.delivery_id=s.id AND x.asked_at=s.askedAt) AS answered FROM (
    SELECT o.id,r.account_id AS accountId,o.response,o.responded_at AS askedAt FROM buoy_outreach o JOIN buoy_renewals r ON ${messageOf('r.id')} WHERE o.reply_hash=?
    UNION ALL SELECT d.delivery_id,p.account_id,d.response,d.responded_at FROM buoy_delegated_plays d JOIN buoy_playbook_runs p ON p.id=d.run_id WHERE d.reply_hash=?) s`,hash,hash)
   .first<{id:string;accountId:string;response:string|null;answered:number}>()
  insist(row,gone,404)
  let {response}=row,answered=!!row.answered
  if(method==='POST'){
   const chosen=await choice(request)
   const result=await respond(env.DB,row.id,chosen,hash,'Buoy, the stop link in a message')
   if(result!=='conflict')response=chosen
   // Asked, dealt with and asked again: the request is open once more. Any other repeat changes nothing.
   const again=result==='repeated'&&chosen==='replied'?await askAgain(env.DB,row.id,hash):null
   if(chosen==='replied')answered=false
   // The account's active owner hears of it in their inbox. The request itself waits for everyone who may work on the account.
   if(result==='recorded'||again)await stmt(env.DB,`INSERT OR IGNORE INTO buoy_inbox(id,person_id,account_id,type,source,title,body,created_at)
    SELECT ?,o.owner_id,o.account_id,'signal',?,?,?,? FROM buoy_account_owners o JOIN oa_operators p ON p.id=o.owner_id AND p.status='active' WHERE o.account_id=?`,
    id(),'outreach-'+chosen+':'+row.id+(again?':'+again:''),chosen==='stop'?'Customer asked for no more messages':again?'Customer asked again that you get in touch':'Customer asked you to get in touch',
    'Answered from the link in message '+row.id+'.',now(),row.accountId).run()
  }
  const button=(value:string,label:string)=>'<form method="post"><input type="hidden" name="response" value="'+value+'"><button type="submit">'+escape(label)+'</button></form>'
  if(response==='stop')return render('You are opted out','<p>We will not send you more of these messages. No request for us to get in touch is open on this message.</p>')
  const withdrawal=response==='replied'&&!answered?' This also withdraws your request for us to get in touch about this message.':''
  const stop='<p><br>If you want no more of these messages, press the button below.'+withdrawal+'</p>'+button('stop','Stop these messages')
  // The first answer stands, so this page promises no call that nobody was asked for.
  if(response==='cancelled')return render('Answer already recorded','<p>We already have an answer to this message. To talk about it, reply to the sender.</p>'+stop)
  const ask=button('replied','Ask us to get in touch')
  if(response&&answered)return render('Answer already recorded','<p>We have your earlier answer, and it is marked as dealt with. If you still want us to get in touch, ask again.</p>'+ask+stop)
  if(response)return render('Thank you','<p>Your request is recorded, and our team can see it. No call or time is arranged yet. If it is urgent, reply to the sender.</p>'+stop)
  return render('Your answer','<p>Would you like to talk about the message we sent you?</p>'+ask+stop)
 }catch(error){
  if(error instanceof Problem)return render('Link unavailable','<p>'+escape(error.message)+'</p>',error.status)
  console.error('Outreach answer failed',error instanceof Error?error.name:'Error')
  return render('Please try again','<p>Your answer was not recorded. Please try again.</p>',503)
 }
}
