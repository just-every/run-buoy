import {ToolRefusal,doorAnswers,type AnswerEntry} from '../../modules/agent-door/index.ts'

// The billing tool that reported a subscription owns it. Say how to change it there.
const undeclared:AnswerEntry=fields=>{
 const answer=doorAnswers.undeclared_arguments(fields),{arguments:names,accepts}=fields as {arguments?:string[];accepts?:string[]}
 if(!names?.includes('subscription')||!accepts?.includes('renewalEvidence'))return answer
 return {message:answer.message+' Nothing was saved, and any recorded subscription is unchanged.',
  next:'To change or clear the subscription, use PUT /api/buoy/v1/accounts/{accountId} with an owner-issued integration token: send the whole account with its current revision and the new subscription, or null to clear it. /api/buoy/v1/openapi.json describes the call. To save the other changes here, leave subscription out and call again. The same idempotency_key still works.'}
}

// The action began and no outcome is on record. If it sends a message, that message may be with the customer.
const unclear='Read the record it was for, and ask staff to check that record, the audit log and the mail service or receiver. Do not repeat it, with this key or a new one. Tell the owner.'
const stopped:AnswerEntry=({decision_id:decision})=>({next:unclear,
 message:`The tool stopped after it started, so its effect is unknown${decision?` (decision ${decision})`:''}. A message it sends may have been sent.`})

export const nativeAnswers = {
 undeclared_arguments: undeclared,
 execution_failed: stopped,
 approval_uncertain: {message:'Buoy cannot confirm the outcome of this approved action. It may have taken effect, and a message it sends may have been sent.',next:unclear},
 native_conflict: {message:'The record no longer accepts this change.',next:'Read the current record and check its revision and status before preparing another action.'},
 native_authority_refused: {message:'The current Buoy role or data grant does not permit this action.',next:'Check the sponsor’s current account, field and action permissions.'},
 read_failure: {message:'Buoy could not measure this cohort.',next:'Check the cohort window and source evidence before requesting a new measure.'},
} satisfies Record<string,AnswerEntry>

const messages = {
 resource_unavailable:'The requested record is unavailable to this agent.',
 revision_conflict:'The account changed. Inspect it again before preparing this action.',
 insufficient_scope:'The credential lacks the required grant.',
 agents_paused:'Agent work is paused in Buoy.',
 unauthenticated:'This credential is no longer active.',
 invalid_arguments:'The submitted values do not match this action or account.',
 native_conflict:nativeAnswers.native_conflict.message,
 native_authority_refused:nativeAnswers.native_authority_refused.message,
 read_failure:nativeAnswers.read_failure.message,
}
export function refusal(code:keyof typeof messages,details?:{next:string}){
 return new ToolRefusal(code,messages[code],details)
}
