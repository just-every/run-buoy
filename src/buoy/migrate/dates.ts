const zoned=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/
export function timeZone(value:unknown):string|undefined{
 if(value===undefined)return undefined
 try{if(typeof value==='string'&&value)return new Intl.DateTimeFormat('en',{timeZone:value}).resolvedOptions().timeZone}catch{/* refused below */}
 throw new Error('Time zone must be an IANA name such as Europe/Berlin.')
}
/** The calendar day a person in `zone` typed. A date picker saves local midnight,
 * which UTC writes as the evening before. Midnight UTC exactly is a plain date,
 * and a numeric offset already states its own calendar day. */
export function calendarDay(text:string,zone:string|undefined):string|null{
 const match=zoned.exec(text)
 if(!match||!Number.isFinite(Date.parse(text)))return null
 if(match[1]!=='Z'||/T00:00:00(?:\.0+)?Z$/.test(text))return text.slice(0,10)
 if(!zone)throw new Error(`Date ${text} is a UTC moment, so its calendar day depends on the time zone it was entered in. Give the time zone.`)
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:zone,calendar:'gregory',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(text)).map(part=>[part.type,part.value]))
 return `${parts.year}-${parts.month}-${parts.day}`
}
/** A date beside the account: a plain day, a moment in `zone`, or a named refusal. */
export function statedDay(value:unknown,field:string,zone:string|undefined):string{
 const text=typeof value==='string'?value.trim():'',day=calendarDay(text,zone)??text
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day)throw new Error(`${field} ${text.slice(0,40)||'(not text)'} is not a calendar date.`)
 return day
}
/** One impossible row proves the whole file was written in the other order. */
export function provenOrder(values:unknown[],order:unknown):void{
 if(order!=='day-first'&&order!=='month-first')return
 for(const [index,value] of values.entries()){
  const match=typeof value==='string'?/^\s*(\d{1,2})\/(\d{1,2})\/\d{4}\s*$/.exec(value):null
  const [day,month]=!match?[1,1]:order==='day-first'?[Number(match[1]),Number(match[2])]:[Number(match[2]),Number(match[1])]
  if(month>12&&month<=31&&day<=12)throw new Error(`Row ${index+1} has the date ${String(value).trim()}, which is impossible ${order}. The other dates in this file would be read wrongly. Check the date order.`)
 }
}
