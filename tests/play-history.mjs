import assert from 'node:assert/strict'
import {publishPlay,task,wait} from './signed-play-fixture.mjs'

// Exercise a real signed wait. Populate tied completions of a different
// play directly in disposable D1, retaining the wait's delegation.
export async function history(l,accountId){
 const p=await l.setup(accountId,[wait,task])
 const active=await p.enroll()
 await l.ok('advance',await active.next())
 assert.equal((await active.progress()).status,'waiting')
 const {book}=await publishPlay(l.api,l.owner,accountId,[task],'Historical review')
 let stamp
 const ids=[]
 const entry=await l.app.db.prepare(`SELECT id FROM buoy_segment_entries
  WHERE account_id=? AND segment_id=? AND exited_at IS NULL`).bind(accountId,book.config.agentAudience.segmentId).first('id')
 assert.ok(entry)
 async function add(n){
  const {db}=l.app
  if(!stamp){
   const latest=await db.prepare('SELECT max(started_at) AS at FROM buoy_playbook_runs WHERE account_id=?').bind(accountId).first('at')
   stamp=new Date(Date.parse(latest)+1).toISOString()
  }
  const batch=Array.from({length:n},(_,i)=>'history-'+String(ids.length+i+1).padStart(5,'0'))
  const rows=JSON.stringify(batch.toReversed())
  await db.batch([
   db.prepare(`INSERT INTO buoy_playbook_runs(id,playbook_id,version_id,account_id,entry_key,owner_id,
    status,revision,account_revision,started_at,updated_at)
    SELECT j.value,?,?,account_id,j.value,owner_id,'completed',j.value,account_revision,?,?
    FROM buoy_playbook_runs,json_each(?) j WHERE buoy_playbook_runs.id=?`)
    .bind(book.id,book.revision,stamp,stamp,rows,active.runId),
   db.prepare(`INSERT INTO buoy_delegated_plays(run_id,business,agent_id,client_id,consent,sponsor_id,sponsor_version,handovers,entry_id)
    SELECT j.value,business,agent_id,client_id,consent,sponsor_id,sponsor_version,handovers,?
    FROM buoy_delegated_plays,json_each(?) j WHERE run_id=?`).bind(entry,rows,active.runId),
  ])
  ids.push(...batch)
 }
 return {p,active,add,ids}
}
