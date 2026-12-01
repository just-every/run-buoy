import {account} from './accounts'
import {auditIfChanged} from './audit-records'
import {date,guard,id,insist,now,stmt,text,type Actor} from './core'
import {revenueInputs} from './revenue'
import {providerAmounts} from './revenue/provider'
import {revenueRateTable} from './revenue/snapshot'
import {commercialFor,readableIds,roleAccess,roleFence,scopeFence,scopeImage} from './roles/access'
import {mayEditScopedAccount} from './roles/account-edit'
import {taskToday} from './tasks'
import {issueFollowUps} from './work'

async function issueAccess(db:D1Database,actor:Actor,accountId:string,write=false){
 const access=await roleAccess(db,actor)
 const fences=[roleFence(db,actor,access)]
 const scope=access.restricted?await scopeImage(db):null
 const readable=scope?new Set(readableIds(scope.value,actor,access)):null
 const canEdit=(id:string)=>!scope||mayEditScopedAccount(scope.value,actor,access,id)
 if(scope){
  insist(['all','team','own'].includes(access.permissions.edit)&&readable!.has(accountId)
   &&(!write||canEdit(accountId)),'Linked issues are outside your current account authority.',403)
  fences.push(scopeFence(db,scope))
 }
 return {access,fences,scope,readable,canEdit}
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
 reporting:{arrMinor:string|null;rateTable:string;on:string;missingRate:boolean}|null
}

export async function linkedIssues(db:D1Database,actor:Actor,accountId:string):Promise<LinkedIssue[]>{
 const {access,fences,scope,readable}=await issueAccess(db,actor,accountId)
 await account(db,accountId)
 const [linked]=await db.batch([stmt(db,`SELECT i.id,i.url,i.shipped_on AS shippedOn,
   a.id AS accountId,json_extract(a.document,'$.name') AS name,json_extract(a.document,'$.renewalDate') AS renewalDate
   FROM buoy_issue_links own JOIN buoy_issues i ON i.id=own.issue_id
   JOIN buoy_issue_links l ON l.issue_id=i.id JOIN buoy_accounts a ON a.id=l.account_id
   WHERE own.account_id=? AND (? IS NULL OR a.id IN (SELECT value FROM json_each(?)))
   ORDER BY i.url,renewalDate,a.id`,accountId,readable===null?null:1,JSON.stringify([...(readable??[])])),
   ...fences,stmt(db,'DELETE FROM buoy_assertions')])
 if(!linked.results.length)return []
 const {accounts:revenue,on,value}=await revenueInputs(db)
 const rateTable=revenueRateTable(value)
 const byAccount=new Map(revenue.map(row=>[row.accountId,row]))
 const providerSources=new Map((Array.isArray(value)?[]:value.billing??[]).map(row=>[row.accountId,row.document]))
 const issues=new Map<string,LinkedIssue>()
 const totals=new Map<string,{native:Map<string,bigint>;usd:bigint;missingRate:boolean}>()
 const owners=new Map(scope?.value.accounts.map(row=>[row.id,row.ownerId]))
 for(const {id,url,shippedOn,accountId,name,renewalDate} of linked.results as (Issue&LinkedAccount)[]){
  let issue=issues.get(id)
  if(!issue){
   issue={id,url,shippedOn,accounts:[],totals:[],missingArrCount:0,reporting:null}
   issues.set(id,issue)
   totals.set(id,{native:new Map(),usd:0n,missingRate:false})
  }
  issue.accounts.push({accountId,name,renewalDate})
  if(commercialFor(access,actor,owners.get(accountId)??null)!=='full'){
   issue.missingArrCount++
   continue
  }
  const revenueAccount=byAccount.get(accountId),current=revenueAccount?.revenue
  const provider=!revenueAccount?.contract&&current?.sourceKind==='billing'?providerSources.get(accountId):null
  const amounts=provider?providerAmounts(provider,rateTable,on).map(row=>({
   currency:row.currency,arrMinor:row.arr.roundedMinor,usdMinor:row.reporting.arrMinor,
  })):current?.currency&&current.arrMinor!==null?[{
   currency:current.currency,arrMinor:current.arrMinor,usdMinor:current.reporting?.arrMinor??null,
  }]:[]
  if(!amounts.length)issue.missingArrCount++
  const total=totals.get(id)!
  for(const {currency,arrMinor,usdMinor} of amounts){
   total.native.set(currency,(total.native.get(currency)??0n)+BigInt(arrMinor))
   if(usdMinor===null)total.missingRate=true
   else total.usd+=BigInt(usdMinor)
  }
 }
 for(const issue of issues.values()){
  const {native,usd,missingRate}=totals.get(issue.id)!
  issue.totals=[...native].sort(([a],[b])=>a.localeCompare(b))
   .map(([currency,arrMinor])=>({currency,arrMinor:String(arrMinor)}))
  if(issue.totals.some(row=>row.currency!=='USD')){
   issue.reporting={arrMinor:missingRate?null:String(usd),rateTable:rateTable.name,on,missingRate}
  }
 }
 await db.batch([...fences,stmt(db,'DELETE FROM buoy_assertions')])
 return [...issues.values()]
}

export async function linkIssue(db:D1Database,actor:Actor,accountId:string,value:unknown){
 const {fences}=await issueAccess(db,actor,accountId,true)
 await account(db,accountId)
 const url=issueUrl(value),linkId=id(),stamp=now(),due=await taskToday(db)
 const result=await db.batch([...fences,
  guard(db,'EXISTS(SELECT 1 FROM buoy_accounts WHERE id=?)',accountId),
  stmt(db,'INSERT INTO buoy_issues(id,url) VALUES(?,?) ON CONFLICT(url) DO NOTHING',id(),url),
  stmt(db,`INSERT INTO buoy_issue_links(id,issue_id,account_id) SELECT ?,id,? FROM buoy_issues WHERE url=?
   ON CONFLICT(issue_id,account_id) DO NOTHING`,linkId,accountId,url),
  auditIfChanged(db,actor,'issue.linked',linkId),
  ...issueFollowUps(db,actor,{linkId},stamp,due),
  stmt(db,'SELECT id,url,shipped_on AS shippedOn FROM buoy_issues WHERE url=?',url),
  stmt(db,'DELETE FROM buoy_assertions')])
 return result.at(-2)!.results[0] as Issue
}

export async function releaseIssue(db:D1Database,actor:Actor,accountId:string,issueId:string,value:unknown){
 const {fences,scope,canEdit}=await issueAccess(db,actor,accountId,true)
 const issue=await stmt(db,`SELECT i.id FROM buoy_issues i JOIN buoy_issue_links l ON l.issue_id=i.id
  WHERE i.id=? AND l.account_id=?`,issueId,accountId).first()
 insist(issue,'This issue is not linked to the account.',404)
 const shippedOn=date(value,'Release date'),stamp=now(),due=await taskToday(db)
 insist(shippedOn<=due,'Release date cannot be in the future.')
 if(scope){
  const editable=scope.value.accounts.filter(row=>canEdit(row.id)).map(row=>row.id)
  const allEditable=`NOT EXISTS(SELECT 1 FROM buoy_issue_links WHERE issue_id=?
   AND account_id NOT IN (SELECT value FROM json_each(?)))`
  const args=[issueId,JSON.stringify(editable)] as const
  insist((await stmt(db,`SELECT ${allEditable} AS allowed`,...args).first<{allowed:number}>())?.allowed,
   'Ask an administrator to record this release.',403)
  fences.push(guard(db,allEditable,...args))
 }
 const result=await db.batch([...fences,
  guard(db,'EXISTS(SELECT 1 FROM buoy_issue_links WHERE issue_id=? AND account_id=?)',issueId,accountId),
  stmt(db,'UPDATE buoy_issues SET shipped_on=?,recorded_at=? WHERE id=? AND shipped_on IS NULL',shippedOn,stamp,issueId),
  auditIfChanged(db,actor,'issue.released',issueId),
  ...issueFollowUps(db,actor,{issueId},stamp,due),
  stmt(db,'SELECT id,url,shipped_on AS shippedOn FROM buoy_issues WHERE id=?',issueId),
  stmt(db,'DELETE FROM buoy_assertions')])
 return result.at(-2)!.results[0] as Issue
}
