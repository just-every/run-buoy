import {ANSWERS,type Answer} from '../renewals/agreements'
import {button,disclosure,escape,form,hidden,textarea} from './html'
import type {Fields} from './types'

export interface OpenQuestion {accountId:string;accountRevision:string;subscriptionId:string;words:string}

/** The three answers about one subscription. The one given is kept until somebody gives another. */
export function agreementAnswer({accountId,accountRevision,subscriptionId}:Omit<OpenQuestion,'words'>,path:string,back:string,title:string,fields?:Fields){
 const key=accountId+'-'+subscriptionId,draft=fields?.action==='renewal-agreement'&&fields.accountId===accountId&&fields.subscriptionId===subscriptionId?fields:undefined
 const option=(value:Answer)=>`<label class="check"><input type="radio" name="answer" value="${value}" required${draft?.answer===value?' checked':''}>${escape(ANSWERS[value])}</label>`
 return disclosure(title,'One answer settles it for good, also for later billing periods, until you give another. It changes no contract and no billing.',
  form('renewal-agreement-'+key,path,hidden('action','renewal-agreement')+hidden('accountId',accountId)+hidden('revision',draft?.revision??accountRevision)+hidden('subscriptionId',subscriptionId)+hidden('returnQuery',back)
   +(Object.keys(ANSWERS) as Answer[]).map(option).join('')+textarea('evidence','What shows it',draft?.evidence,true,'maxlength="1000"')+button('Save answer')).replace(' data-draft',''),'renewal-agreement-panel-'+key,!!draft)
}
/** One open question in words, with its answers for whoever may give one. */
export const agreementQuestion=(question:OpenQuestion,path:string,back:string,mayAnswer:boolean,fields?:Fields)=>
 '<p>'+escape(question.words)+'</p>'+(mayAnswer?agreementAnswer(question,path,back,'Answer this question',fields):'')
