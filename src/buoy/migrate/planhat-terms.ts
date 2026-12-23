import type {MoveInRecord} from './carried'
import {words} from './churnzero-records'
import {statedDay} from './dates'

type Row=Record<string,unknown>
const shift=(day:string,days:number)=>new Date(Date.parse(day)+days*86400000).toISOString().slice(0,10)
const between=(from:string,to:string)=>Math.round((Date.parse(to)-Date.parse(from))/86400000)
/** The same day some months earlier, or that month's last day. */
function monthsBefore(day:string,months:number){
 const [year,month,date]=day.split('-').map(Number),first=new Date(Date.UTC(year,month-1-months,1))
 const last=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate()
 return new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth(),Math.min(date,last))).toISOString().slice(0,10)
}
const present=(value:unknown)=>value!==null&&value!==undefined&&value!==''

/** Planhat uses a notice period only on a licence that renews by itself. */
function notice(license:Row,lastDay:string):number|null{
 const count=license.noticePeriod,unit=String(license.noticeUnit??'').toLowerCase().replace(/s$/,'')
 if(license.autoRenews!==true||!present(count))return null
 if(typeof count!=='number'||!Number.isSafeInteger(count)||count<0)throw new Error('noticePeriod must be a whole number.')
 if(unit==='day')return count
 if(unit==='week')return count*7
 const next=shift(lastDay,1)
 if(unit==='month'||unit==='year')return between(monthsBefore(next,unit==='year'?count*12:count),next)
 throw new Error(`noticeUnit ${unit||'(empty)'} is not day, week, month or year.`)
}
/** A licence ends on the day the next term starts, unless Planhat says that toDate itself is covered. */
function covered(license:Row,zone:string|undefined):string{
 const field=present(license.toDate)?'toDate':'renewalDate'
 if(!present(license[field]))throw new Error('A running licence has no end date. Give the confirmed last day, or add this customer by hand.')
 const day=statedDay(license[field],field,zone)
 return field==='toDate'&&license.toDateIncluded===true?day:shift(day,-1)
}

/** What the running licences state about one customer. The first one to end sets the date. */
export function planhatTerm(licenses:Row[],companyRenewal:unknown,companyField:string,zone:string|undefined):
 {lastDay:string;noticeDays:number|null;evidence:string;contract:MoveInRecord['contract']}{
 if(!licenses.length){
  if(!present(companyRenewal))throw new Error('Planhat states neither a running licence nor a renewal date. Give the confirmed date.')
  return {lastDay:shift(statedDay(companyRenewal,companyField,zone),-1),noticeDays:null,evidence:`The day before ${companyField} on the Planhat company. No running licence was exported.`,contract:{amount:null,currency:null,startDate:null}}
 }
 const terms=licenses.map(license=>({license,lastDay:covered(license,zone)})).sort((a,b)=>a.lastDay.localeCompare(b.lastDay))
 const [first]=terms,start=(license:Row)=>present(license.fromDate)?statedDay(license.fromDate,'fromDate',zone):null
 const currencies=new Set(licenses.map(license=>words(license._currency,40)?.toUpperCase()??null)),[currency]=currencies
 const amounts=licenses.map(license=>license.arr),known=currencies.size===1&&amounts.every((value):value is number=>typeof value==='number'&&Number.isFinite(value))
 const lines=terms.map(({license,lastDay})=>`${words(license.product,80)??'Licence'}, ${present(license.arr)?`${license._currency??''} ${license.arr} a year`.trim():'no amount'}, ${start(license)??'start unknown'} to ${lastDay}${typeof license.autoRenews==='boolean'?license.autoRenews?', renews by itself':', does not renew by itself':''}`)
 const evidence='Planhat licence'+(lines.length>1?'s':'')+': '+lines.join('; ')
 return {lastDay:first.lastDay,noticeDays:notice(first.license,first.lastDay),evidence:evidence.length>500?evidence.slice(0,499)+'…':evidence,
  contract:{amount:known?String(Math.round(amounts.reduce((sum,value)=>sum+value,0)*100)/100):null,currency:currencies.size===1?currency:null,startDate:start(first.license)}}
}
