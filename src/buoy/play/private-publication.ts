import {digest} from '../access'
import {guard,id,insist,object,stmt} from '../core'
import type {Access,Evidence} from './access'
import {audienceEntry,unsuppressed} from './audience'
import {definition,hasPrivateWait,privateSteps} from './model'
import {publicationWrites} from './publication'

const operation=(e:Access,key:string)=>digest(JSON.stringify([...e.identity,key]))

export async function replayPublication(e:Access,key:string){
 const receipt=await stmt(e.db,`SELECT 1 FROM buoy_private_publications d
  JOIN buoy_playbook_versions v ON v.id=d.version_id
  WHERE d.operation=? AND d.account_id=? AND d.handovers=? AND (${hasPrivateWait})=?`,
  await operation(e,key),e.accountId,e.handovers,Number(e.scope==='playbook.publish_private_waits')).first()
 insist(receipt,'Original publication delegation required.',403)
}

export const reentrySummary=(days:number)=>
 `Manual only, re-entry after ${days} ${days===1?'day':'days'} from run start, once completed or exited`

export async function privatePublication(e:Evidence,args:Record<string,unknown>,key:string){
 const {db,actor,accountId,handovers,identity}=e
 const input=object(args.config)
 const config=definition({reentryDays:30,...input,ownerId:actor.id,trigger:{kind:'manual'},failureThreshold:1})
 const waits=e.scope==='playbook.publish_private_waits'
 insist(privateSteps(config,waits),'Use delegated tasks and place each permitted duration directly between two tasks.')
 const {segmentId,segmentRevision}=config.agentAudience!
 const audience=audienceEntry(e,segmentId,segmentRevision)
 insist(audience&&e.a.stage!=='churned'&&await stmt(db,'SELECT 1 WHERE '+unsuppressed,accountId,accountId).first(),
  'Review the current account and segment.',409)
 const {entry,segment}=audience
 const previous=args.replace===undefined?null:object(args.replace)
 const bookId=previous?String(previous.playbookId):id(),version=id()
 // A person publication (including staff disable) ends agent editing.
 // Never adopt a normal book, revive its old runs or cross delegations.
 const owned=`EXISTS(SELECT 1 FROM buoy_playbooks p JOIN buoy_private_publications d ON d.version_id=p.revision
  JOIN buoy_playbook_versions v ON v.id=p.revision AND (${hasPrivateWait})=?
  WHERE p.id=? AND p.revision=? AND d.account_id=? AND d.business=? AND d.agent_id=? AND d.client_id=?
  AND d.consent=? AND d.sponsor_id=? AND d.sponsor_version=? AND d.handovers=? AND d.entry_id=?)`
 const params=[Number(waits),bookId,previous?.versionId,accountId,...identity,handovers,entry.id]
 if(previous)insist(await stmt(db,'SELECT 1 WHERE '+owned,...params).first(),'Review your current private version.',409)
 const items=[previous?'Replace '+bookId+' version '+previous.versionId:'New private playbook',
  config.name,config.enabled?'Enabled':'Disabled',reentrySummary(config.reentryDays),
  'Sponsor '+actor.id+' revision '+actor.door!.sponsorVersion,'Handovers '+handovers,
  'Segment '+segment.name+' '+segmentId+' revision '+segmentRevision+' entry '+entry.id,
  ...config.steps.map(s=>s.kind==='wait'?'Elapsed wait '+s.id+' for '+s.seconds+' seconds: '+s.title:
   'Private task '+s.id+' due in '+s.dueDays+' days: '+s.title)]
 const apply=async()=>{
  const op=await operation(e,key)
  await db.batch([...e.guards({kind:'account',id:accountId}),e.source(),
   guard(db,unsuppressed,accountId,accountId),...(previous?[guard(db,owned,...params)]:[]),
   ...publicationWrites(db,actor,bookId,previous?String(previous.versionId):undefined,version,config,e.at.toISOString()),
   stmt(db,`INSERT INTO buoy_private_publications(version_id,account_id,business,agent_id,client_id,consent,
    sponsor_id,sponsor_version,handovers,entry_id,operation) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    version,accountId,...identity,handovers,entry.id,op),stmt(db,'DELETE FROM buoy_assertions')])
  return {playbookId:bookId,versionId:version,enabled:config.enabled,reentryDays:config.reentryDays}
 }
 return {items,apply}
}
