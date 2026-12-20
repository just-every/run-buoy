import {canonicalJson} from '../../modules/import-kit/src/d1/index.ts'
import {digest} from '../access'
import {insist,stmt,type Actor} from '../core'
import type {Image} from '../segments/snapshot'
import type {Segment} from '../segments/rules'

export type Baseline={revision:string;segmentId:string;health:string;healthScore:number|null;arrMinor:number;currency:string;arrReference:string;customerSince:string;tenureDays:number;tenureField:string;asOf:string}
export type Subject={account_id:string;pair_index:number;cohort:'enrolled'|'comparison';baseline:string;run_id:string|null}
export type Experiment={id:string;request:string;document:string;revision:string;status:'proposed'|'approved';proposed_at:string;prepared_by:string;approved_by:string|null;approved_at:string|null;approval_reference:string|null;health_report_id:string|null;renewal_report_id:string|null;playbook_id:string|null}
export const get=async(db:D1Database,key:string)=>{const row=await stmt(db,'SELECT * FROM buoy_experiments WHERE id=?',key).first<Experiment>();insist(row,'Experiment not found.',404);return row}
export const subjects=async(db:D1Database,key:string)=>(await stmt(db,'SELECT * FROM buoy_experiment_accounts WHERE experiment_id=? ORDER BY pair_index,cohort',key).all<Subject>()).results

export type Assignment={accountId:string;baseline:Baseline;pairIndex:number;cohort:Subject['cohort']}

// Only a signed preparation has a reproducible opaque revision. Keep the
// assignment proof in the revision so erasure need not find a second roster.
// A display label or a guessed operation key cannot establish this binding.
export async function signedRevision(actor:Actor,key:string,document:object,segment:Segment,pairs:Assignment[],image:Image){
 const door=actor.door
 insist(door?.consent&&door.envelope,'A signed experiment requires a Business policy.',403)
 const business=JSON.parse(door.envelope).business
 const roster=pairs.map(p=>({...p,
  entry:image.entries.find(e=>e.segmentId===segment.id&&e.accountId===p.accountId&&!e.exitedAt)?.id??null,
  owner:image.owners.find(o=>o.accountId===p.accountId)?.ownerId??null,
 })).sort((a,b)=>a.pairIndex-b.pairIndex||a.cohort.localeCompare(b.cohort))
 return digest(canonicalJson({key,document,segmentRevision:segment.revision,roster,
  business,agent:door.agentId,client:door.clientId??null,
  sponsor:actor.id,version:door.sponsorVersion,consent:door.consent}))
}
