import {account} from './accounts'
import {auditIfChanged} from './audit-records'
import {date,guard,id,insist,now,stmt,text,type Actor} from './core'
import {revenueInputs} from './revenue'
import {roleAccess,roleFence} from './roles/access'
import {taskToday} from './tasks'
import {issueFollowUps} from './work'

async function issueAccess(db:D1Database,actor:Actor){
 const access=await roleAccess(db,actor)
 insist(!access.restricted,'Linked issues require company-wide account access.',403)
 return roleFence(db,actor,access)
}

function issueUrl(value:unknown){
 const input=text(value,'Issue URL',2000)
 const url=URL.canParse(input)?new URL(input):null
 insist(url&&/^https?:\/\//i.test(input)&&!/[\u0000-\u0020\u007f\\]/.test(input)&&!url.username&&!url.password,
  'Enter a complete HTTP or HTTPS issue URL without credentials.')
 insist(url.href.length<=2000,'Issue URL is limited to 2,000 characters.')
 return url.href
}

type Issue = {id:string;url:string;shippedOn:string|null}
type LinkedAccount = {accountId:string;name:string;renewalDate:string}
export type LinkedIssue = Issue & {
 accounts:LinkedAccount[]
 totals:{currency:string;arrMinor:string}[]
 missingArrCount:number
}

export async function linkedIssues(db:D1Database,actor:Actor,accountId:string):Promise<LinkedIssue[]>{
 const access=await issueAccess(db,actor)
 await account(db,accountId)
 const [,linked]=await db.batch([access,stmt(db,`SELECT i.id,i.url,i.shipped_on AS shippedOn,
   a.id AS accountId,json_extract(a.document,'$.name') AS name,json_extract(a.document,'$.renewalDate') AS renewalDate
   FROM buoy_issue_links own JOIN buoy_issues i ON i.id=own.issue_id
   JOIN buoy_issue_links l ON l.issue_id=i.id JOIN buoy_accounts a ON a.id=l.account_id
   WHERE own.account_id=? ORDER BY i.url,renewalDate,a.id`,accountId),stmt(db,'DELETE FROM buoy_assertions')])
 if(!linked.results.length)return []
 const revenue=(await revenueInputs(db)).values
 const issues=new Map<string,LinkedIssue>()
 const totals=new Map<string,Map<string,bigint>>()
 for(const {id,url,shippedOn,accountId,name,renewalDate} of linked.results as (Issue&LinkedAccount)[]){
  let issue=issues.get(id)
  if(!issue){
   issue={id,url,shippedOn,accounts:[],totals:[],missingArrCount:0}
   issues.set(id,issue)
   totals.set(id,new Map())
  }
  issue.accounts.push({accountId,name,renewalDate})
  const values=revenue.get(accountId),amount=values?.['revenue.arrMinor'],currency=values?.['revenue.currency']
  if(typeof amount!=='number'||typeof currency!=='string'){
   issue.missingArrCount++
   continue
  }
  const byCurrency=totals.get(id)!
  byCurrency.set(currency,(byCurrency.get(currency)??0n)+BigInt(amount))
 }
 for(const issue of issues.values()){
  issue.totals=[...totals.get(issue.id)!].sort(([a],[b])=>a.localeCompare(b))
   .map(([currency,arrMinor])=>({currency,arrMinor:String(arrMinor)}))
 }
 return [...issues.values()]
}

export async function linkIssue(db:D1Database,actor:Actor,accountId:string,value:unknown){
 const access=await issueAccess(db,actor)
 await account(db,accountId)
 const url=issueUrl(value),linkId=id(),stamp=now(),due=await taskToday(db)
 const result=await db.batch([access,
  guard(db,'EXISTS(SELECT 1 FROM buoy_accounts WHERE id=?)',accountId),
  stmt(db,'INSERT INTO buoy_issues(id,url) VALUES(?,?) ON CONFLICT(url) DO NOTHING',id(),url),
  stmt(db,`INSERT INTO buoy_issue_links(id,issue_id,account_id) SELECT ?,id,? FROM buoy_issues WHERE url=?
   ON CONFLICT(issue_id,account_id) DO NOTHING`,linkId,accountId,url),
  auditIfChanged(db,actor,'issue.linked',linkId),
  ...issueFollowUps(db,actor,url,stamp,due),
  stmt(db,'SELECT id,url,shipped_on AS shippedOn FROM buoy_issues WHERE url=?',url),
  stmt(db,'DELETE FROM buoy_assertions')])
 return result.at(-2)!.results[0] as Issue
}

export async function releaseIssue(db:D1Database,actor:Actor,accountId:string,issueId:string,value:unknown){
 const access=await issueAccess(db,actor)
 const issue=await stmt(db,`SELECT i.url FROM buoy_issues i JOIN buoy_issue_links l ON l.issue_id=i.id
  WHERE i.id=? AND l.account_id=?`,issueId,accountId).first<{url:string}>()
 insist(issue,'This issue is not linked to the account.',404)
 const shippedOn=date(value,'Release date'),stamp=now(),due=await taskToday(db)
 insist(shippedOn<=stamp.slice(0,10),'Release date cannot be in the future.')
 const result=await db.batch([access,
  guard(db,'EXISTS(SELECT 1 FROM buoy_issue_links WHERE issue_id=? AND account_id=?)',issueId,accountId),
  stmt(db,'UPDATE buoy_issues SET shipped_on=?,recorded_at=? WHERE id=? AND shipped_on IS NULL',shippedOn,stamp,issueId),
  auditIfChanged(db,actor,'issue.released',issueId),
  ...issueFollowUps(db,actor,issue.url,stamp,due),
  stmt(db,'SELECT id,url,shipped_on AS shippedOn FROM buoy_issues WHERE id=?',issueId),
  stmt(db,'DELETE FROM buoy_assertions')])
 return result.at(-2)!.results[0] as Issue
}
