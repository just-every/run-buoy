import {guard,id,now,stmt} from '../core'

export type Unowned={id:string;document:string;revision:string}

/** A step in the history that gave the renewal to somebody and judged nothing about it. */
export const ONLY_OWNER=`(json_extract(old_value,'$.ownerId') IS NOT json_extract(new_value,'$.ownerId') AND json_remove(old_value,'$.ownerId')=json_remove(new_value,'$.ownerId'))`

/** Gives open renewals without an owner to one person, each with its history.
 * An outcome that waits for a yes names no owner, so it goes on waiting as it was prepared. */
export const renewalOwner=(db:D1Database,renewals:Unowned[],ownerId:string,by:string,source:string)=>renewals.flatMap(({id:renewalId,document,revision})=>{
 const next=JSON.stringify({...JSON.parse(document),ownerId}),given=id()
 return [guard(db,'EXISTS(SELECT 1 FROM buoy_renewals WHERE id=? AND revision=?)',renewalId,revision),
  stmt(db,'UPDATE buoy_renewals SET document=?,revision=? WHERE id=?',next,given,renewalId),
  stmt(db,`UPDATE buoy_proposals SET payload=json_set(payload,'$.renewalRevision',?) WHERE status='prepared'
   AND json_extract(payload,'$.renewalId')=? AND json_extract(payload,'$.renewalRevision')=?`,given,renewalId,revision),
  stmt(db,`INSERT INTO buoy_renewal_history(id,record_id,field_key,old_value,new_value,actor,source,recorded_at)
   VALUES(?,?,'pipeline',?,?,?,?,?)`,id(),renewalId,document,next,by,source,now())]
})
