// An invented company, exported the way ChurnZero's REST API writes it today.
// Run it for the raw pages: node fixtures/move-in/churnzero/company.mjs DIRECTORY [YYYY-MM-DD]
// Field names, page shape, null values and UTC date-times follow
// https://app.churnzero.net/developers (Account, Contact, UserAccount, Task,
// Journey, JourneyMilestone, JourneyProgress, JourneyMilestoneStepProgress,
// Note, Pagination and Data Types). README.md lists what rests on what.
import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

const DAY=86400000,zone='Europe/Berlin',tenant='https://nordlicht.eu1app.churnzero.net/public/v1'
const format=new Intl.DateTimeFormat('en-US',{timeZone:zone,hour:'2-digit',hourCycle:'h23'})
export const plus=(day,n)=>new Date(Date.parse(day)+n*DAY).toISOString().slice(0,10)
/** A date typed in Berlin is stored as Berlin midnight and written in UTC: the evening before. */
const local=day=>{
 const start=Date.parse(day)
 for(const hours of [1,2])if(format.format(start-hours*3600000)==='00')return new Date(start-hours*3600000).toISOString().replace('.000Z','Z')
 throw new Error('No local midnight')
}
const names=['Bäckerei Größe & Söhne','Zażółć Gęślą Sp. z o.o.','Ærø Fjordfærge ApS','Crêperie L’Étoile','Ångström Mätteknik AB','Muñoz e Hijos','Łódź Print, "Quick" Division','İzmir Lojistik']
const people=[[901,'Jana','Kühn',true],[902,'Tomás','Reyes',true],[903,'Aoife','Byrne',true],[904,'Ralf','Weiß',false]]

export function company(today=new Date().toISOString().slice(0,10)){
 const stamp=plus(today,-3)+'T08:15:42.1193978Z'
 const users=people.map(([Id,FirstName,LastName,active])=>({Id,CanLogIn:active,Email:FirstName.normalize('NFD').replace(/[^A-Za-z]/g,'').toLowerCase()+'@nordlicht.example',FirstName,LastName,Name:FirstName+' '+LastName,IsActive:active,HasAccounts:true,Title:'Customer Success Manager',ObjectLastModifiedDate:stamp}))
 const accounts=[],contacts=[],tasks=[],notes=[],truth=[]
 // Six renewals fall inside the coming month. The first two are at risk.
 const due=[5,9,13,18,22,27]
 for(let i=0;i<120;i++){
  const Id=40001+i,externalId='NL-'+String(1001+i),renewal=plus(today,i<6?due[i]:40+i*2),amount=i%7===3?(4800+i*12.5).toFixed(2):String(3600+i*240)
  const currency=i%10===9?'GBP':i%10===8?'CHF':'EUR',notice=[30,60,90][i%3],owner=i<115?901+i%3:904
  const plain=i%11===10 // The CRM sync wrote these as plain dates at midnight UTC.
  accounts.push({Id,BillingAddressCity:i%2?'Hamburg':'Kraków',BillingAddressCountry:i%2?'DE':'PL',ContactsCount:2,CrmId:null,EndDate:null,ExternalId:externalId,IsActive:true,LicenseCount:10+i,
   Name:names[i]??'Kunde '+(i+1)+(i%2?' GmbH':' AG'),NextRenewalDate:i===119?null:plain?renewal+'T00:00:00Z':local(renewal),NpsScore:null,ObjectCreatedDate:'2024-02-01T09:00:00Z',ObjectLastModifiedDate:stamp,
   PrimaryChurnScoreValue:i<2?'22':i%5===0?null:String(60+i%35),StartDate:local(plus(renewal,-365)),Tags:i===3?['Reference customer']:[],TotalContractAmount:amount,UserAccountId:owner,
   'Cf/NoticeDays':i===40||i===41?null:notice,'Cf/ContractReference':i===42?null:'Order '+externalId+'/2026 §7','Cf/Currency':i===43?null:currency})
  truth.push({externalId,score:accounts.at(-1).PrimaryChurnScoreValue,name:accounts.at(-1).Name,renewal:i===119?null:renewal,start:plus(renewal,-365),notice:i===40||i===41?null:notice,reference:i===42?null:'Order '+externalId+'/2026 §7',amount,currency:i===43?null:currency,owner})
  for(const who of [0,1])contacts.push({Id:70001+contacts.length,AccountId:Id,CrmId:null,Email:i===50&&who?null:`kontakt${who}@${externalId.toLowerCase()}.example`,ExternalId:externalId+'-'+who,
   FirstName:who?'Zoë':'Jürgen',LastName:'Nº'+(i+1),FullName:(who?'Zoë':'Jürgen')+' Nº'+(i+1),Name:(who?'Zoë':'Jürgen')+' Nº'+(i+1),MarketingEmailUnsubscribed:false,ObjectLastModifiedDate:stamp,OpenTrackingEnabled:true,Tags:[]})
 }
 // One person asked for no more mail. The same address also serves a second customer, where the flag was never set.
 Object.assign(contacts[2],{Email:'m.sorensen@advisor.example',FirstName:'Maja',LastName:'Sørensen',FullName:'Maja Sørensen',Name:'Maja Sørensen',MarketingEmailUnsubscribed:true})
 Object.assign(contacts[8],{Email:'M.Sorensen@advisor.example',FirstName:'Maja',LastName:'Sørensen',FullName:'Maja Sørensen',Name:'Maja Sørensen'})
 // Old rows and a duplicate left by a CRM sync.
 for(let i=0;i<3;i++)accounts.push({...accounts[60+i],Id:39001+i,ExternalId:'NL-09'+i,Name:'Alt '+(i+1)+' KG',IsActive:false,EndDate:local(plus(today,-400)),NextRenewalDate:local(plus(today,-400)),TotalContractAmount:null})
 accounts.push({...accounts[20],Id:41999,ObjectCreatedDate:'2026-06-03T02:00:00Z',ContactsCount:0,UserAccountId:null,'Cf/NoticeDays':null,'Cf/ContractReference':null})
 contacts.push({...contacts[4],Id:79001,AccountId:39001,Email:'alt@alt1.example',FullName:'Alte Kontaktperson',Name:'Alte Kontaktperson',ExternalId:'NL-090-0'})
 const task=(AccountId,Subject,dueOn,owner,extra={})=>tasks.push({Id:50001+tasks.length,AccountId,CloseDate:null,Comments:null,ContactId:null,DueDate:local(dueOn),IsClosed:false,IsHighPriority:false,JourneyId:null,JourneyMilestoneId:null,NoteId:null,PlayId:null,PlayStepId:null,Subject,TaskPriorityId:2,TaskStatusId:1,UserAccountId:owner,ObjectLastModifiedDate:stamp,...extra})
 task(40001,'Send the revised offer to Bäckerei Größe',plus(today,1),901,{IsHighPriority:true})
 task(40002,'Call Maja, do not write',plus(today,2),902,{IsHighPriority:true})
 for(let i=0;i<18;i++)task(40010+i*5,['Quarterly review','Check seat usage','Ask for a reference'][i%3],plus(today,i-4),accounts[9+i*5].UserAccountId)
 for(let i=0;i<4;i++)task(40004+i,'Onboarding: confirm the data feed',plus(today,3+i),accounts[3+i].UserAccountId,{JourneyId:11,JourneyMilestoneId:112,Comments:'Kick-off done, feed not confirmed.'})
 task(39001,'Win back?',plus(today,-390),904)
 for(let i=0;i<30;i++)task(40050+i,'Welcome call',plus(today,-60-i),accounts[49+i].UserAccountId,{IsClosed:true,TaskStatusId:3,CloseDate:stamp})
 const note=(AccountId,Content,day,Sentiment=null)=>notes.push({Id:60001+notes.length,AccountId,Contacts:[],Content,Name:'Health note',NoteDate:day+'T09:30:00Z',NoteTypeId:1,PublishDate:day+'T09:30:00Z',Sentiment,Tags:[],Tasks:[],Topics:[]})
 note(40001,'<p>New finance lead asks for <b>15% off</b>. Export still fails on Mondays.</p>',plus(today,-6),'Negative')
 note(40002,'<p>Usage down since the reorganisation. Maja wants calls, no e-mail.</p>',plus(today,-11),'Negative')
 for(let i=0;i<20;i++)note(40003+i*4,'<p>Steady. Next review as planned.</p>',plus(today,-20-i))
 const journeys=[{Id:11,Name:'Onboarding 90 Tage',Description:'Kick-off to first value',IsActive:true,ExpectedDuration:90}]
 const milestones=['Kick-off','Data feed','Training','First value','Handover'].map((Name,i)=>({Id:111+i,JourneyId:11,Name,ExpectedDuration:18}))
 const progress=[0,1,2,3].map(i=>({Id:81+i,AccountId:40004+i,BeginDate:local(plus(today,-30)),DaysIn:30,DaysLeft:60,DaysOver:0,EndDate:null,IsCompleted:false,IsFailed:false,JourneyId:11,JourneyInstanceId:91+i,Status:'On Track'}))
 const steps=progress.flatMap((row,i)=>milestones.map((m,k)=>({Id:8001+i*5+k,AccountId:row.AccountId,IsCompleted:k===0,JourneyId:11,JourneyInstanceId:row.JourneyInstanceId,JourneyMilestoneId:m.Id,JourneyMilestoneTaskId:200+k,JourneyMilestoneAchievementId:null,TaskId:k===1?tasks.find(t=>t.AccountId===row.AccountId&&t.JourneyId).Id:null,TaskStatusId:k===0?3:1})))
 return {today,zone,truth,collections:{Account:accounts,Contact:contacts,UserAccount:users,Task:tasks,Note:notes,Journey:journeys,JourneyMilestone:milestones,JourneyProgress:progress,JourneyMilestoneStepProgress:steps}}
}
/** One file per response page of 100, as the API returns them. */
export function pages({collections}){
 return Object.entries(collections).flatMap(([entity,rows])=>Array.from({length:Math.ceil(rows.length/100)},(_,i)=>[`${entity}.${i+1}.json`,
  {'@odata.context':`${tenant}/$metadata#${entity}`,value:rows.slice(i*100,(i+1)*100),...(rows.length>(i+1)*100?{'@odata.nextLink':`${tenant}/${entity}?$skip=${(i+1)*100}`}:{})}]))
}
if(import.meta.url===pathToFileURL(process.argv[1]??'').href){
 const [,,directory,day]=process.argv
 if(!directory)throw new Error('Name an output directory.')
 mkdirSync(directory,{recursive:true})
 for(const [name,page] of pages(company(day)))writeFileSync(join(directory,name),JSON.stringify(page,null,1),{flag:'wx'})
}
