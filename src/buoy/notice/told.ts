import {stmt} from '../core'

export type NoticeMail='sending'|'accepted'|'uncertain'|'failed'|'development'
export interface Told {personId:string;name:string;on:string;mail:string}
type Row={accountId:string;day:string;personId:string;name:string|null;on:string;email:NoticeMail}

const words:Record<NoticeMail,string>={
 accepted:'accepted by the mail service',uncertain:'sent, but the mail service did not confirm it',
 sending:'started, but its result was never recorded',failed:'refused by the mail service',development:'not sent: development mail on this computer',
}
/** Who has been mailed about which last notice day. A refused mail told nobody, so it is left out. */
export async function noticesTold(db:D1Database){
 const {results}=await db.prepare(`SELECT t.account_id AS accountId,t.notice_day AS day,m.person_id AS personId,o.display_name AS name,m.on_date AS "on",m.email
  FROM buoy_notice_told t JOIN buoy_notice_mails m ON m.id=t.mail_id LEFT JOIN oa_operators o ON o.id=m.person_id
  WHERE m.email<>'failed' ORDER BY m.created_at DESC,m.id`).all<Row>()
 const told=new Map<string,Told[]>()
 for(const {accountId,day,personId,name,on,email} of results){
  const key=accountId+' '+day,list=told.get(key)??[]
  // The latest mail to each person is enough.
  if(!list.some(row=>row.personId===personId))told.set(key,[...list,{personId,name:name??'A former colleague',on,mail:words[email]}])
 }
 return (accountId:string,day:string|null)=>told.get(accountId+' '+day)??[]
}
/** The mail and every day it names, for one transaction before anything is sent. A person gets one mail for a period. */
export const reserveNotice=(db:D1Database,mail:{id:string;personId:string;period:string;on:string;at:string},days:{accountId:string;day:string}[])=>[
 stmt(db,"INSERT INTO buoy_notice_mails(id,person_id,period,on_date,created_at,email) VALUES(?,?,?,?,?,'sending')",mail.id,mail.personId,mail.period,mail.on,mail.at),
 stmt(db,"INSERT OR IGNORE INTO buoy_notice_told(mail_id,account_id,notice_day) SELECT ?,json_extract(value,'$.accountId'),json_extract(value,'$.day') FROM json_each(?)",
  mail.id,JSON.stringify(days.map(({accountId,day})=>({accountId,day})))),
]
export const noticeSent=(db:D1Database,mailId:string,email:NoticeMail)=>stmt(db,'UPDATE buoy_notice_mails SET email=? WHERE id=?',email,mailId).run()
