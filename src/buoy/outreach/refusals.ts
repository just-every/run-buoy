// The mail relay refuses some recipients before anything leaves. A stored
// reason is its own code, with its reason after a colon when it gives one.
const recipient='business_mail_recipient_'
export const heldReason=recipient+'forbidden:outside_mail_off'
const limited='Nothing was sent. The mail service’s sending limit is used up for now. Once it has ended, read the record again and send with a new key.'
const steps:Record<string,string>={
 rate_limited:limited,
 provider_rate_limited:limited,
 [heldReason]:'Nothing was sent. The owner has not turned on mail to customers in the mail service. Keep this message as a draft. Once the owner has turned it on, read the record again and send with a new key.',
 [recipient+'opted_out']:'Nothing was sent. This person asked for no more messages. Never write to them again.',
 [recipient+'did_not_ask']:'Nothing was sent. This person answered “I did not ask for this” to an earlier mail. Do not write to them again.',
}

/** The one next step for an outcome. An unknown reason stays readable as itself. */
export function nextStepFor(status:string|null,route:string,reason:string|null){
 if(status==='refused')return steps[reason??'']??'Nothing was sent. Fix the cause named in reason, then read the record again and send with a new key.'
 if(status==='unconfirmed')return 'This message may have been sent. Never repeat it. Ask staff to check '+(route==='mail'?'the mail service.':'the receiver for the delivery ID.')
 if(status==='http-error')return 'The receiver answered with an error and may have acted. Never repeat it. Ask staff to check the receiver for the delivery ID.'
 return null
}
