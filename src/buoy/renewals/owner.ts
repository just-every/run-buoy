import {guard,id,now,stmt} from '../core'

export type Unowned={id:string;document:string;revision:string}

/** Gives open renewals without an owner to one person, each with its history. */
export const renewalOwner=(db:D1Database,renewals:Unowned[],ownerId:string,by:string,source:string)=>renewals.flatMap(({id:renewalId,document,revision})=>{
 const next=JSON.stringify({...JSON.parse(document),ownerId})
 return [guard(db,'EXISTS(SELECT 1 FROM buoy_renewals WHERE id=? AND revision=?)',renewalId,revision),
  stmt(db,'UPDATE buoy_renewals SET document=?,revision=? WHERE id=?',next,id(),renewalId),
  stmt(db,`INSERT INTO buoy_renewal_history(id,record_id,field_key,old_value,new_value,actor,source,recorded_at)
   VALUES(?,?,'pipeline',?,?,?,?,?)`,id(),renewalId,document,next,by,source,now())]
})
