import type {Bindings} from '../../auth.server'
import {fontHead} from '../../base/font-head'
import {rejectedResponse} from '../../base/rejected-response'
import {themeFrame} from '../../base/theme-frame'
import branding from '../../branding.json'
import {insist,Problem} from '../core'
import {businessSettings} from '../door/business'
import {button,escape,field} from '../ui/html'
import {answerInvitation,findInvitation,invitationHash,localNps,npsPath} from './invitations'

/** A page a customer opens. It carries the company's name, the only one they know. */
export async function document(env:Bindings,title:string,body:string,status:number,method:string){
 const name=String(await businessSettings(env).resolve('display_name',branding.name))
 const frame=await themeFrame({href:'/rer-theme.css',productName:name,accentColor:branding.primaryColor})
 const html=`<!doctype html><html lang="en"${frame.htmlClass}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} · ${escape(name)}</title>${fontHead}${frame.head}</head><body><main>${frame.brand}<h1>${escape(title)}</h1>${body}</main></body></html>`
 return new Response(method==='HEAD'?null:html,{status,headers:{
  'content-type':'text/html; charset=utf-8','cache-control':'no-store','referrer-policy':'strict-origin',
  'x-content-type-options':'nosniff','x-robots-tag':'noindex',
  'content-security-policy':`default-src 'none'; ${frame.policy}; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
  ...(status===405?{allow:'GET, HEAD, POST'}:{}),
 }})
}

function responseForm(error?:string){
 return (error?`<p role="alert">${escape(error)}</p>`:'')+
  '<p>How likely are you to recommend us? Use 0 for “Not at all likely” and 10 for “Extremely likely”.</p>'+
  '<form method="post">'+field('score','Your score (0–10)','','number',true,'min="0" max="10" step="1"')+button('Submit survey')+'</form>'
}

async function submittedScore(request:Request){
 insist(request.headers.get('content-type')?.split(';')[0]==='application/x-www-form-urlencoded','Submit the survey form.',415)
 const reader=request.body?.getReader()
 insist(reader,'Choose a whole score from 0 to 10.')
 let raw=''
 for(;;){
  const {done,value}=await reader.read()
  if(done)break
  if(raw.length+value.length>64){void reader.cancel();throw new Problem(413,'The survey form is too large.')}
  raw+=String.fromCharCode(...value)
 }
 const score=/^score=(10|[0-9])$/.exec(raw)
 insist(score,'Choose a whole score from 0 to 10.')
 return Number(score[1])
}

export async function surveyReplyPage(request:Request,env:Bindings){
 const url=new URL(request.url),method=request.method
 if(!url.pathname.startsWith('/survey/'))return null
 const render=async(title:string,body:string,status=200)=>rejectedResponse(request,await document(env,title,body,status,method))
 const match=npsPath.exec(url.pathname)
 try{
  insist(localNps(env)&&match,'This survey link is unavailable or has expired.',404)
  insist(url.origin===env.AUTH_ORIGIN&&(!request.headers.has('host')||request.headers.get('host')===url.host),'Invalid request host.',403)
  insist(['GET','HEAD','POST'].includes(method),'Choose an allowed request method.',405)
  const hash=await invitationHash(env,match[1])
  if(method==='POST'){
   insist(request.headers.get('origin')===env.AUTH_ORIGIN&&request.headers.get('sec-fetch-site')!=='cross-site','Open the survey link before submitting.',403)
   const result=await answerInvitation(env,hash,await submittedScore(request))
   return render('Thank you for your feedback',result.replayed?'<p>Your response was already recorded.</p>':'<p>Your response is recorded.</p>')
  }
  const invitation=await findInvitation(env.DB,hash)
  insist(invitation,'This survey link is unavailable or has expired.',404)
  return invitation.answered
   ?render('Thank you for your feedback','<p>Your response was already recorded.</p>')
   :render('Relationship survey',responseForm())
 }catch(error){
  if(error instanceof Problem){
   if(error.status===400||error.status===409)return render('Relationship survey',responseForm(error.message),error.status)
   return render('Survey unavailable',`<p>${escape(error.message)}</p>`,error.status)
  }
  console.error('NPS survey failed',error instanceof Error?error.name:'Error')
  return render('Survey unavailable','<p>Please try again.</p>',503)
 }
}
