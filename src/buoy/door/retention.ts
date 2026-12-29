import type {Bindings} from '../../auth.server'
import {preparedRead,type ToolContext,type ToolDefinition} from '../../modules/agent-door/index.ts'
import {date,insist,now} from '../core'
import {roleFence,scopeFence} from '../roles/access'
import {managerFinancialBook} from '../roles/reports'
import {retentionSources} from '../renewals/retention-sources'
import {dueBook,type DueRow} from '../renewals/retention'
import {counts,nativeTotals} from '../renewals/retention-totals'
import {doorAuthority} from './authority'
import {nativeActor,nativeCall} from './native'
import {refusal} from './refusal'
import {evidenceAccess,observationUri,renewalUri} from './resources'
import {retentionInput,retentionOutput} from './retention-schema'

const scope='renewals.retention'
const definition=[
 'Terms due in [from,to) UTC, including later approvals, in current owner and team scope.',
 'Account counts can overlap across outcomes. Renewed includes expansions and contractions.',
 'ARR is a yearly rate in native minor units. sourceKind distinguishes staff and agent records. Opening uses same-term evidence dated before from.',
 'For each currency compare resolvedDueArrMinor with resultArrMinor for the same resolved pairs. Retained is the lesser of each pair. With conflicting_source the approved amounts are history only.',
 'An approval stays unresolved with billing_not_confirmed until the linked subscription shows the new term.',
 'Billing shows a later subscription observation. Separate account evidence, when permitted, shows current billed totals and unlinked decisions without renewal credit.',
 'No collections, historical status reconstruction, FX or causal attribution.',
].join(' ')

async function permitted(env:Bindings,args:Record<string,unknown>,ctx:ToolContext){
 if(!ctx.consent||ctx.door!=='mcp')throw refusal('insufficient_scope')
 const {actor,person,access}=await nativeActor(env,ctx,scope)
 const from=date(args.from,'From'),to=date(args.to,'To')
 insist(from<to,'Choose a nonempty UTC window.')
 const {image,accounts}=await managerFinancialBook(env.DB,person,access)
 const ids=accounts.filter(a=>args.ownerId===undefined||args.ownerId===a.ownerId).map(a=>a.id)
 if(args.ownerId!==undefined&&!ids.length)throw refusal('resource_unavailable')
 return {actor,person,access,image,ids,from,to}
}

function links(rows:DueRow[]){
 const resources=new Map<string,string>()
 for(const r of rows){
  if(r.renewalId)resources.set(renewalUri(r.renewalId),'Renewal evidence')
  if(r.sourceKind==='stripe-test')for(const source of [r.source,r.opening,r.billing]){
   if(source)resources.set(observationUri(source.id)!,'Retained Stripe billing observation')
  }
 }
 return [...resources].map(([uri,name])=>({uri,name}))
}

export function retentionTool(env:Bindings):ToolDefinition{
 // Bind the record count used by policy to this request's exact account set.
 const admitted=preparedRead((args:Record<string,unknown>,ctx:ToolContext)=>permitted(env,args,ctx))
 return {
  name:'buoy.'+scope,scope,title:'Reconcile renewals due in a UTC window',
  description:'For a signed CS manager, owner or admin, report outcomes by due term and account with native ARR, evidence and gaps. Separate renewals.list access can supply MCP links for permitted staff.',
  readOnly:true,classes:['standard'],clauses:['RENEW-001','REPORT-001','SURFACE-001','SURFACE-007'],untrusted:true,
  inputSchema:retentionInput,outputSchema:retentionOutput,
  classify:(args,ctx)=>nativeCall(async()=>{
   const {ids}=await admitted.prepare(args,ctx)
   return [{class:'standard',facts:{measure:ids.length}}]
  }),
  run:(args,ctx)=>nativeCall(async()=>{
   const {actor,person,access,image,ids,from,to}=await admitted.take(args,ctx)
   const asOf=now(),unfinished=to>asOf.slice(0,10),db=env.DB
   const full=ctx.scopes.includes('renewals.list')&&evidenceAccess(person,access).billing
   const {book,evidence}=await retentionSources(db,ids,{from,to,asOf},full,[
    doorAuthority(db,actor,false,scope),roleFence(db,person,access),scopeFence(db,image),
   ])
   try{
    const {rows,excluded,missingHistoryAccounts}=dueBook(book,{from,to,asOf})
    const applicable=new Set([...rows,...excluded].map(row=>row.accountId))
    const accountEvidence=evidence?.filter(e=>e.unlinkedDecisions.length||e.billed&&applicable.has(e.accountId))??null
    const partial=unfinished||missingHistoryAccounts>0||excluded.length>0||rows.some(row=>row.gaps.length)||accountEvidence?.some(e=>e.unlinkedDecisions.length)
    const coverage=missingHistoryAccounts===book.size?'no_source':partial?'partial':'complete'
    const reason=coverage==='no_source'?'No term history in the selected book.':
     rows.some(r=>r.gaps.includes('conflicting_decisions'))?'Conflicting decisions excluded from movement. Review the original approvals on the account.':
     rows.some(r=>r.gaps.includes('conflicting_source'))?'Conflicting contract rates for the same dates. Review source and conflictingSource before comparing ARR.':
     partial?'Check unfinished dates, missing history, exclusions, unlinked decisions and row gaps.':'All applicable retained terms assessed.'
    const result={from,to,ownerId:args.ownerId??null,timezone:'UTC',asOf,definition,coverage,reason,unfinished,
     scopeAccounts:book.size,missingHistoryAccounts,counts:counts(rows),native:nativeTotals(rows),rows,excluded,accountEvidence}
    return {result,resources:full?links(rows):[]}
   }catch{throw refusal('read_failure')}
  }),
 }
}
