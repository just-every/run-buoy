import type {DecisionConflict} from '../renewals/decisions'
import {date,escape,pathId,section} from './html'

type Account={id:string;name:string;decisionReview?:string[]}
export const reviewDates=(days:string[])=>days.map(day=>
 '<a href="/app/forecast?period=month&amp;start='+escape(day.slice(0,7))+'-01">'+date(day)+'</a>').join(', ')

// Always iterate the selected book. Scoped homes receive only dates
// already allowed on the account, never the underlying approvals.
export function decisionReview(accounts:Account[],conflicts?:DecisionConflict[]){
 const byAccount=new Map<string,Set<string>>()
 for(const {accountId,renewalDate} of conflicts??[]){
  if(!byAccount.has(accountId))byAccount.set(accountId,new Set())
  byAccount.get(accountId)!.add(renewalDate)
 }
 const rows=accounts.flatMap(account=>{
  const days=conflicts?[...byAccount.get(account.id)??[]].sort():account.decisionReview
  const href='/app/accounts/'+pathId(account.id)+(conflicts?'#decisions':'')
  return days?.length?['<li><a href="'+href+'">'+escape(account.name)+'</a> · '+reviewDates(days)+'</li>']:[]
 })
 if(!rows.length)return ''
 const next=conflicts?'Compare the original approvals with the account owner before contacting the customer.':'Ask an owner or administrator to compare the original approvals.'
 return section('Conflicting decisions','<p>These results are unknown. '+next+' Choose a date to see that month’s results across your visible accounts.</p><ul class="reasons">'+rows.join('')+'</ul>','decision-review')
}
