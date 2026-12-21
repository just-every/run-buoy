import {insist,object,text} from '../core'
import {FIELDS,segmentInput,type Rules} from '../segments/rules'
import {emailTemplate,type EmailTemplate} from './email-drafts'
export interface Step {id:string;kind:'task'|'wait'|'branch'|'approval'|'external'|'fields'|'playbook'|'email-draft'|'webhook';title:string;next:number;otherwise?:number;rules?:Rules;seconds?:number;timeoutSeconds?:number;dueDays?:number;delegated?:boolean;channel?:'email'|'slack'|'webhook';values?:Record<string,unknown>;playbookId?:string;playbookVersion?:string;template?:EmailTemplate;url?:string}
export interface Definition {agentAudience?:{segmentId:string;segmentRevision:string;sendStepId?:string};name:string;ownerId:string;enabled:boolean;reentryDays:number;failureThreshold:number;trigger:{kind:'manual'|'rule'|'segment'|'stage'|'renewal'|'contract-start'|'webhook';rules?:Rules;segmentId?:string;stage?:string;days?:number};entry:Rules|null;exit:Rules|null;steps:Step[]}
const keys=(o:Record<string,unknown>,allowed:string[])=>insist(Object.keys(o).every(k=>allowed.includes(k)),'Unsupported playbook configuration field.')
const integer=(v:unknown,min:number,max:number,label:string)=>{insist(typeof v==='number'&&Number.isInteger(v)&&v>=min&&v<=max,`${label} must be a whole number from ${min} to ${max}.`);return v}
export const rules=(value:unknown,fields:Record<string,'text'|'number'>=FIELDS):Rules=>segmentInput({name:'Playbook condition',mode:'dynamic',rules:value,accountIds:[],tier:null,stage:null},new Set(),undefined,fields).rules
export function definition(input:unknown,fields:Record<string,'text'|'number'>=FIELDS):Definition {
 const parseRules=(value:unknown)=>rules(value,fields)
 const d=object(input);keys(d,['name','ownerId','enabled','reentryDays','failureThreshold','trigger','entry','exit','steps','agentAudience'])
 insist(typeof d.enabled==='boolean','Choose whether enrollment is enabled.')
 const trigger=object(d.trigger);keys(trigger,['kind','rules','segmentId','stage','days'])
 insist(['manual','rule','segment','stage','renewal','contract-start','webhook'].includes(String(trigger.kind)),'Choose a supported enrollment trigger.')
 const normalized:Definition['trigger']={kind:trigger.kind as Definition['trigger']['kind']}
 if(trigger.kind==='rule')normalized.rules=parseRules(trigger.rules)
 if(trigger.kind==='segment')normalized.segmentId=text(trigger.segmentId,'Entry segment',100)
 if(trigger.kind==='stage'){insist(['onboarding','adoption','expansion','renewal','churned'].includes(String(trigger.stage)),'Choose a lifecycle stage.');normalized.stage=String(trigger.stage)}
 if(trigger.kind==='renewal'||trigger.kind==='contract-start')normalized.days=integer(trigger.days,-365,365,'Renewal offset')
 insist(Array.isArray(d.steps)&&d.steps.length>=1&&d.steps.length<=32,'Use 1 to 32 ordered steps.')
 const count=d.steps.length,ids=new Set<string>()
 const steps:Step[]=d.steps.map((value,index)=>{
  const s=object(value);keys(s,['id','kind','title','next','otherwise','rules','seconds','timeoutSeconds','dueDays',...(s.kind==='task'?['delegated']:[]),'channel','values','playbookId','playbookVersion',...(s.kind==='email-draft'?['template']:[]),...(s.kind==='webhook'?['url']:[])])
  const stepId=text(s.id,'Step id',80);insist(/^[a-zA-Z0-9_-]+$/.test(stepId)&&!ids.has(stepId),'Step ids must be unique letters, numbers, dashes or underscores.');ids.add(stepId)
  insist(typeof s.kind==='string'&&['task','wait','branch','approval','external','fields','playbook','email-draft','webhook'].includes(s.kind),'Choose a supported playbook step, such as a task, email draft, webhook or approval.')
  const step:Step={id:stepId,kind:s.kind as Step['kind'],title:text(s.title,'Step title',500),next:s.next===undefined?index+1:integer(s.next,index+1,count,'Next step index')}
  if(s.kind==='email-draft')step.template=emailTemplate(s.template)
  if(s.kind==='playbook'){step.playbookId=text(s.playbookId,'Child playbook',100);if(s.playbookVersion!==undefined)step.playbookVersion=text(s.playbookVersion,'Child playbook version',100)}
  if(s.kind==='fields'){const values=object(s.values);insist(Object.keys(values).length>0&&Object.keys(values).length<=20,'A field step changes 1–20 custom fields.');step.values=values}
  if(s.kind==='task'&&s.delegated!==undefined){
   insist(typeof s.delegated==='boolean','Choose whether the task is delegated.')
   step.delegated=s.delegated
  }
  if(s.kind==='task')step.dueDays=integer(s.dueDays??0,0,365,'Task due offset')
  if(s.kind==='wait'){step.seconds=integer(s.seconds??0,0,31536000,'Wait duration');if(s.rules!==undefined)step.rules=parseRules(s.rules);if(s.timeoutSeconds!==undefined)step.timeoutSeconds=integer(s.timeoutSeconds,1,31536000,'Condition timeout');insist(step.seconds>0||step.rules,'A wait needs a duration or condition.');insist(!step.timeoutSeconds||step.rules,'Timeouts apply to condition waits.')}
  if(s.kind==='branch'){step.rules=parseRules(s.rules);step.otherwise=integer(s.otherwise,index+1,count,'Other branch index')}
  if(s.kind==='external'){insist(['email','slack','webhook'].includes(String(s.channel)),'Choose email, Slack or webhook receipt.');step.channel=s.channel as Step['channel']}
  if(s.kind==='webhook')step.url=text(s.url,'Webhook endpoint URL',2048)
  return step
 })
 // A delegated task must never release an automatic dispatch.
 insist(!steps.some(s=>s.delegated)||!steps.some(s=>s.kind==='webhook'),'Keep automatic webhooks separate from delegated task playbooks.')
 let agentAudience:Definition['agentAudience']
 if(d.agentAudience!==undefined){
  const a=object(d.agentAudience)
  keys(a,['segmentId','segmentRevision','sendStepId'])
  const sendStepId=a.sendStepId===undefined?undefined:text(a.sendStepId,'Delegated draft step',80)
  insist(trigger.kind==='manual'&&steps.every(s=>['branch','wait','approval'].includes(s.kind)||
   (s.kind==='task'&&s.delegated)||(s.kind==='email-draft'&&s.id===sendStepId)),
   'Use manual enrollment, waits, branches, person approvals, delegated tasks and at most one named draft.')
  insist(!sendStepId||steps.some(s=>s.kind==='email-draft'&&s.id===sendStepId),'Choose the exact draft step.')
  agentAudience={segmentId:text(a.segmentId,'Approved segment',100),segmentRevision:text(a.segmentRevision,'Approved segment revision',100),sendStepId}
 }
 return {...(agentAudience?{agentAudience}:{}),name:text(d.name,'Playbook name',100),ownerId:text(d.ownerId,'Run owner',100),enabled:d.enabled as boolean,reentryDays:integer(d.reentryDays,1,365,'Re-enrollment interval'),failureThreshold:integer(d.failureThreshold,1,500,'Failure threshold'),trigger:normalized,entry:d.entry==null?null:parseRules(d.entry),exit:d.exit==null?null:parseRules(d.exit),steps}
}

// Check the entire pinned version on publication and again on selection.
// The signed private path never interprets a task prefix as a safe version.
export function privateSteps(d:Definition,waits?:boolean){
 return d.trigger.kind==='manual'&&!!d.agentAudience&&d.agentAudience.sendStepId===undefined&&!d.entry&&!d.exit&&
  d.steps.length>0&&(waits===undefined||d.steps.some(s=>s.kind==='wait')===waits)&&d.steps.every((s,i,steps)=>
   s.next===i+1&&(s.kind==='task'?s.delegated===true:
    s.kind==='wait'&&steps[i-1]?.kind==='task'&&steps[i+1]?.kind==='task'&&
    !s.rules&&s.timeoutSeconds===undefined&&Number.isInteger(s.seconds)&&s.seconds!>0&&s.seconds!<=31536000))
}

// Classify the immutable version, even after staff replace or disable a book.
export const hasPrivateWait=`EXISTS(SELECT 1 FROM json_each(v.document,'$.steps') step
 WHERE json_extract(step.value,'$.kind')='wait')`
