import {outcomeName} from '../renewals/outcome-names'
import {approvalParts} from './band'
import {button,escape,form,hidden,section} from './html'
import {awaitsApproval,canManage,type Proposal,type State} from './types'

const path='/app/renewals',anchor='renewal-approvals'
const renewalOf=(proposal:Proposal)=>(proposal.payload as Proposal['payload']&{renewalId?:string}).renewalId

/** Every answer that waits for a yes, before the board and the list, which can be long. */
export function waitingApprovals(state:State){
 if(!canManage(state))return ''
 const waiting=state.proposals.flatMap(proposal=>{
  const renewalId=renewalOf(proposal),account=state.accounts.find(a=>a.id===proposal.accountId)
  return renewalId&&account&&awaitsApproval(proposal,account)?[{proposal,renewalId,account}]:[]
 })
 return waiting.length?section('Waiting for your approval',(waiting.length>1?`<p><a href="${path}/together">Read them on one page and approve several at once</a></p>`:'')+'<ul class="journal">'+waiting.map(({proposal,renewalId,account})=>
  `<li class="record"><a href="${path}?renewal=${encodeURIComponent(renewalId)}#${anchor}">${escape(account.name)}</a><p>${escape(outcomeName(proposal.payload.outcome))} · ${escape(proposal.payload.reason)}</p></li>`).join('')+'</ul>','renewals-waiting'):''
}

/** What was prepared for one renewal, with the button that approves it. */
export function renewalApprovals(renewalId:string,accountId:string,state:State){
 const account=state.accounts.find(a=>a.id===accountId)
 return section('Pending renewal approvals','<ul class="journal">'+state.proposals.filter(p=>renewalOf(p)===renewalId).map(p=>{
  const open=account&&awaitsApproval(p,account)
  return '<li class="record"><h3>'+escape(outcomeName(p.payload.outcome)||p.payload.title)+'</h3><p>'+escape(p.status)+' · '+escape(p.payload.reason??'')+'</p>'
   +(p.status==='prepared'&&!open?'<p>The account or this renewal changed after this was prepared, so it can no longer be approved. Prepare it again.</p>':approvalParts(p))
   +(open&&canManage(state)?form('renewal-approve-'+p.id,path,hidden('action','renewal-approve')+hidden('proposalId',p.id)+hidden('renewalId',renewalId)+button('Approve this renewal outcome')):'')+'</li>'
 }).join('')+'</ul>',anchor)
}
