import {ToolRefusal,type DoorAnswer} from '../../modules/agent-door/index.ts'

export const nativeAnswers = {
 native_conflict: {message:'The record no longer accepts this change.',next:'Read the current record and check its revision and status before preparing another action.'},
 native_authority_refused: {message:'The current Buoy role or data grant does not permit this action.',next:'Check the sponsor’s current account, field and action permissions.'},
 read_failure: {message:'Buoy could not measure this cohort.',next:'Check the cohort window and source evidence before requesting a new measure.'},
} satisfies Record<string,DoorAnswer>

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
