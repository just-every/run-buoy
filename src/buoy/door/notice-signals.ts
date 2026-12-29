import {NOTICE_UNCONFIRMED,noticeDate,type Account} from '../health'
import type {readRenewal} from '../renewals/judged'

export const SOON=7
/** Today and the 13 days after it: what the weekly mail and its list name, so every day known a week ahead is named at least a week ahead. */
export const NOTICE_AHEAD=14
export const daysUntil=(day:string,today:string)=>Math.round((Date.parse(day)-Date.parse(today))/86400000)
type Term=Pick<ReturnType<typeof readRenewal>,'noticeDeadline'|'outcome'|'offer'|'sourceKind'>&{renewsItself:boolean}
type Asked={account:Account;term:Term|null;dueOn:string|null;held:boolean;answered:boolean;today:string}
const signal=(kind:string,detail:string)=>({kind,detail})

/** The notice day is the last day either side can still act, often months before the term ends. */
export function noticeSignals({account,term,dueOn,held,answered,today}:Asked){
 const deadline=term?term.noticeDeadline??null:dueOn===account.renewalDate?noticeDate(account):null
 // Terms can end on another day than the account says. Its notice period is not confirmed for them then,
 // but the day it would give must not pass unheard. A billing period ends without any notice.
 const other=deadline===null&&dueOn!==null&&!term?.sourceKind&&account.noticeDays!==null
 const day=other?noticeDate({renewalDate:dueOn,noticeDays:account.noticeDays}):deadline
 const left=held||day===null||day===dueOn?null:daysUntil(day,today),soon=!answered&&left!==null&&left>=0&&left<=SOON
 // An offer without an answer is open work. Close to the notice day, or after it, the silence itself is the risk.
 const sent=term&&!term.outcome&&!answered?term.offer?.sent:undefined
 const silent=!!sent&&left!==null&&left<=SOON&&!(left<0&&term!.renewsItself)
 const by=other?' by the notice period on the account':''
 return {deadline,day,assumed:other,left,soon,
  risks:silent?[signal('no-answer',`Offer sent on ${sent.sentOn}, no answer recorded yet. The last day to give notice ${left<0?'was':'is'} ${day}${by}.`)]:[],
  dates:[
   ...(soon?[signal('notice-ends',`Last day to give notice is ${day}${by}, ${left?`in ${left} ${left===1?'day':'days'}`:'today'}, with no decision.`)]:[]),
  ],
  // Said on every listed row without raising its priority: the date itself is still the recorded one.
  notes:[
   ...(held||dueOn===null||deadline!==null?[]:account.noticeDays===null?[signal('notice-not-confirmed',NOTICE_UNCONFIRMED)]
    :other?[signal('notice-not-confirmed',`The account states its notice period for ${account.renewalDate}, but these terms end on ${dueOn}. Correct the date that is wrong.`)]:[]),
   // A customer moved in late, or left without a decision, has a day that no list ever named. Say it until the term ends.
   ...(left!==null&&left<0&&dueOn!>=today&&!silent&&!answered?[signal('notice-passed',`The last day to give notice was ${day}${by}, with no decision.${term?.renewsItself?' These terms are confirmed to renew themselves.':''}`)]:[]),
   ...(sent&&!silent?[signal('offer-sent',`Offer sent on ${sent.sentOn}, no answer recorded yet.`)]:[]),
  ]}
}
