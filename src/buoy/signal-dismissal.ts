import {insist,now,text} from './core'

export function dismissalInput(input:Record<string,unknown>){
 insist(Object.keys(input).every(key=>['reason','until'].includes(key)),'Only a reason and dismissal deadline can be supplied.')
 const reason=text(input.reason,'Dismissal reason',1000),createdAt=now()
 insist(typeof input.until==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(input.until),'Choose an explicit ISO UTC dismissal deadline.')
 const deadline=Date.parse(input.until),instant=Date.parse(createdAt)
 insist(Number.isFinite(deadline)&&new Date(deadline).toISOString().replace('.000Z','Z')===input.until.replace('.000Z','Z')&&deadline>instant&&deadline<=instant+365*86400000,'Dismissal deadline must be a real future UTC instant within 365 days.')
 return {reason,until:new Date(deadline).toISOString(),createdAt}
}
