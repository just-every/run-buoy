import {condition,playConfig} from './play-fixture.mjs'

export const draft={id:'adoption',kind:'email-draft',title:'Invite the champion to a usage review',
 template:{subject:'Adoption at {{account.name}}',body:'Hello {{contact.name}}, which part of onboarding needs help?'}}
export const branch={id:'check',kind:'branch',title:'Check renewal proximity',rules:condition('daysToRenewal','lte',90),otherwise:2}
export const wait={id:'delay',kind:'wait',title:'Wait for evidence',seconds:60}
export const task={id:'prepare',kind:'task',title:'Review usage privately',delegated:true,dueDays:2}

export async function publishPlay(api,owner,accountId,steps=[branch,draft,wait],name='Adoption recovery'){
 const segment=await api('/segments','POST',{name:'Approved '+accountId,mode:'static',accountIds:[accountId],
  rules:{match:'all',conditions:[]},tier:null,stage:null,playbook:null},201)
 const {revision}= (await api('/segments')).segments.find(row=>row.id===segment.id)
 const email=steps.find(s=>s.kind==='email-draft')
 const config=playConfig(owner,{name,agentAudience:{segmentId:segment.id,segmentRevision:revision,sendStepId:email?.id},
  entry:condition('daysToRenewal','gte',0),steps})
 const book=await api('/playbooks','POST',{config},201)
 if(!email)return {book}
 if(!(await api('/customer-people')).definitions.some(d=>d.key==='play_outreach'))
  await api('/customer-fields','POST',{key:'play_outreach',label:'Approved customer play step',type:'text'},201)
 const {id}=await api('/customer-people','POST',{kind:'contact',name:'Lab lead',accountIds:[accountId],source:'Synthetic directory'},201)
 const contact=async()=>(await api('/customer-people')).records.find(p=>p.id===id)
 const permission=async(value=book.revision+':'+email.id)=>api('/customer-people/'+id+'/fields','PUT',{
  revision:(await contact()).revision,values:value?{play_outreach:value}:{},sourceAccountId:accountId,source:'Lab permission for this play version and step'})
 await permission()
 return {book,contact,permission}
}
