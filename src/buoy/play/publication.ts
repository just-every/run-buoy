import {auditRecord} from '../audit-records'
import {guard,stmt,type Actor} from '../core'
import type {Definition} from './model'

// Count other active definitions inside the write transaction. A revision
// of an active book needs no additional slot. A reactivation needs one.
export const activeCapacity=(db:D1Database,bookId:string)=>
 guard(db,'(SELECT count(*) FROM buoy_playbooks WHERE enabled=1 AND id<>?)<50',bookId)

export function publicationWrites(db:D1Database,actor:Actor,bookId:string,previous:string|undefined,
 version:string,config:Definition,at:string){
 const document=JSON.stringify(config)
 const publisher=actor.door?'agent:'+actor.door.agentId+' for person:'+actor.id:'person:'+actor.id
 return [
  guard(db,"EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active')",config.ownerId),
  previous===undefined?guard(db,'NOT EXISTS(SELECT 1 FROM buoy_playbooks WHERE id=?)',bookId):
   guard(db,'EXISTS(SELECT 1 FROM buoy_playbooks WHERE id=? AND revision=?)',bookId,previous),
  ...(config.enabled?[activeCapacity(db,bookId)]:[]),
  stmt(db,`INSERT INTO buoy_playbooks(id,revision,document,enabled,published_at) VALUES(?,?,?,?,?)
   ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,document=excluded.document,
   enabled=excluded.enabled,published_at=excluded.published_at`,bookId,version,document,Number(config.enabled),at),
  stmt(db,'INSERT INTO buoy_playbook_versions(id,playbook_id,document,published_by,published_at) VALUES(?,?,?,?,?)',
   version,bookId,document,publisher,at),
  auditRecord(db,actor,'playbook.published',bookId),
 ]
}
