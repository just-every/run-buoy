import {boundedBody} from '../access'
import {auditIfChanged} from '../audit-records'
import {id,insist,now,stmt,text,type Actor} from '../core'

export const attachmentLimitKiB = 256
const bytesLimit = attachmentLimitKiB * 1024
const planLimit = 10
const accountLimit = 50
type Attachment = {id:string; planId:string; filename:string; byteSize:number}
const metadata = 'id,plan_id AS planId,filename,byte_size AS byteSize'

export const grantAttachments = (db:D1Database,grantId:string,planId:string) =>
 stmt(db,`SELECT ${metadata} FROM buoy_portal_attachments WHERE plan_id=? AND grant_id=? ORDER BY recorded_at,id`,planId,grantId).all<Attachment>()

export const accountAttachments = (db:D1Database,accountId:string) =>
 stmt(db,`SELECT ${metadata} FROM buoy_portal_attachments WHERE account_id=? ORDER BY recorded_at,id`,accountId).all<Attachment>()

export const staffAttachmentPath = (accountId:string,planId:string,attachmentId:string) =>
 `/api/buoy/accounts/${encodeURIComponent(accountId)}/plans/${encodeURIComponent(planId)}/attachments/${encodeURIComponent(attachmentId)}`

export async function attachFile(db:D1Database,actor:Actor,grant:{id:string;account_id:string;plan_id:string;person_id:string;revision:string},fence:()=>D1PreparedStatement,request:Request){
 const contentType=request.headers.get('content-type')??''
 insist(/^multipart\/form-data\s*;/i.test(contentType),'Choose a file to upload.',415)
 const bytes=await boundedBody(request,bytesLimit+16*1024,`Upload one file up to ${attachmentLimitKiB} KiB.`)
 const form=await new Response(bytes,{headers:{'content-type':contentType}}).formData().catch(()=>null)
 insist(form,'Invalid file upload.')
 insist(form.get('revision')===grant.revision,'Access changed. Reload before continuing.',409)
 const files=form.getAll('file'),file=files[0]
 insist(files.length===1&&file instanceof File&&file.size>0,'Choose one nonempty file.')
 insist(file.size<=bytesLimit,`Upload one file up to ${attachmentLimitKiB} KiB.`,413)
 const filename=text(file.name,'File name',180)
 insist(filename!=='.'&&filename!=='..'&&!/[\p{Cc}\p{Cf}\/\\]/u.test(filename),'Use a file name without path separators or control characters.')
 const attachmentId=id(),content=await file.arrayBuffer()
 const [,saved]=await db.batch([
  fence(),
  stmt(db,`INSERT INTO buoy_portal_attachments(id,account_id,plan_id,person_id,grant_id,filename,byte_size,content,recorded_at)
   SELECT ?,?,?,?,?,?,?,?,? WHERE (SELECT count(*) FROM buoy_portal_attachments WHERE plan_id=?)<?
   AND (SELECT count(*) FROM buoy_portal_attachments WHERE account_id=?)<?`,
   attachmentId,grant.account_id,grant.plan_id,grant.person_id,grant.id,filename,file.size,content,now(),grant.plan_id,planLimit,grant.account_id,accountLimit),
  auditIfChanged(db,actor,'portal.attachment-uploaded','portal-attachment:'+attachmentId),
  stmt(db,'DELETE FROM buoy_assertions'),
 ])
 insist(saved.meta.changes===1,`The plan can hold ${planLimit} files and the account can hold ${accountLimit} files. Ask your account owner about other ways to share this file.`,409)
 return {id:attachmentId}
}

export async function downloadAttachment(db:D1Database,fences:D1PreparedStatement[],accountId:string,planId:string,attachmentId:string,grantId?:string){
 const result=await db.batch<{filename:string;content:number[]}>([
  ...fences,
  stmt(db,`SELECT a.filename,a.content FROM buoy_portal_attachments a JOIN buoy_success_plans p ON p.id=a.plan_id AND p.account_id=a.account_id
   WHERE a.account_id=? AND a.plan_id=? AND a.id=?${grantId===undefined?'':' AND a.grant_id=?'}`,accountId,planId,attachmentId,...(grantId===undefined?[]:[grantId])),
  stmt(db,'DELETE FROM buoy_assertions'),
 ])
 const row=result[fences.length].results[0]
 insist(row,'Attachment not found.',404)
 const fallback=row.filename.replace(/[^\x20-\x7e]|["%\\]/g,'_')
 const encoded=encodeURIComponent(row.filename).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase())
 return new Response(Uint8Array.from(row.content),{headers:{
  'content-type':'application/octet-stream',
  'content-disposition':`attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`,
  'cache-control':'no-store',
  'x-content-type-options':'nosniff',
 }})
}
