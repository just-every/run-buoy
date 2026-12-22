// One invented week at Merrow Rostering, a synthetic company selling staff rostas to sixty customers.
// Every fact enters through the staff, contract, customer, usage and approval doors a buyer uses.
import assert from 'node:assert/strict'
import {BuoyUsage} from '../sdk/usage.mjs'
import {pairedWorker} from './cohort-journey.mjs'

export const days=['2054-01-05','2054-01-06','2054-01-07','2054-01-08','2054-01-09'] // Monday to Friday
export const week={from:days[0],to:'2054-01-10'}
const DAY=86400000
export const shift=(day,n)=>new Date(Date.parse(day)+n*DAY).toISOString().slice(0,10)

// The ten terms ending within a month. Money is annual USD in minor units.
// `drop` is how many of three regular users stop before Monday.
export const due=[
 {id:'thornbury',name:'Thornbury Ferries',end:'2054-01-09',arr:4800000,contact:'Iris Vane'},
 {id:'ashgrove',name:'Ashgrove Clinics',end:'2054-01-12',arr:9600000,contact:'Noor Haddad',urgent:3},
 {id:'pellworth',name:'Pellworth Foods',end:'2054-01-15',arr:3600000,contact:'Tom Ridley',drop:2},
 {id:'kitwell',name:'Kitwell Logistics',end:'2054-01-20',arr:7200000,contact:'Jo Marsh'},
 {id:'marram',name:'Marram Hotels',end:'2054-01-22',arr:6000000,contact:'Lena Oduya',seats:3},
 {id:'quillon',name:'Quillon Labs',end:'2054-01-26',arr:2400000,contact:'Priya Nair',drop:2},
 {id:'sandiway',name:'Sandiway Schools',end:'2054-01-28',arr:3000000,contact:'Mark Eley'},
 {id:'oakmere',name:'Oakmere Care',end:'2054-01-30',arr:5400000,contact:'Beth Sorrel',drop:1},
 {id:'burnell',name:'Burnell Print',end:'2054-02-02',arr:1800000,contact:'Sam Okoro'},
 {id:'tolland',name:'Tolland Energy',end:'2054-02-03',arr:12000000,contact:'Ada Fenn',drop:2},
]
// Fifty later terms. Three use the product less, one owes money.
const words=['Alder','Birch','Cinder','Dunlin','Ember','Fallow','Gannet','Heron','Islay','Juniper','Kestrel','Lapwing','Merlin','Nettle','Osprey','Plover','Quarry','Rowan','Sorrel','Teasel','Upland','Vetch','Willow','Yarrow','Zephyr']
const later=words.flatMap((word,i)=>['Works','Trust'].map((kind,j)=>{
 const n=i*2+j
 return {id:(word+'-'+kind).toLowerCase(),name:word+' '+kind,end:shift('2054-02-16',n*6),arr:(12+n%9*4)*100000,contact:'Contact '+(n+1),
  ...({7:{drop:2},19:{drop:1},33:{drop:2},12:{overdue:true}}[n]??{})}
}))
export const book=[...due,...later]
const users=row=>row.drop||due.includes(row)?3:1 // regular users with a reviewed identity

// The company's own staff do everything in here. The agent under test only has the signed grant.
export async function customerWeek({customers=book,...options}={}){
 let instant=Date.parse(shift(days[0],0)+'T06:00:00Z')
 const app=await pairedWorker({...options,clock:()=>instant})
 const {api}=app
 // Business renews its short-lived signed policy as the clock moves.
 const at=async(day,hour=6)=>{instant=Date.parse(day+'T00:00:00Z')+hour*3600000;await app.refresh()}
 try{
  const state=()=>api('/state'),owner=(await state()).operator.id
  const source=await api('/usage/sources','POST',{name:'Merrow product events',kind:'native',reference:'Product event export',staleDays:30})
  const {secret}=await api('/usage/sources/'+source.id+'/credentials','POST',{label:'Product server',scope:['track','event']})
  const sdk=new BuoyUsage({origin:app.origin,sourceId:source.id,credential:secret,fetch:(url,init)=>app.dispatch(new Request(url,{...init,headers:{...init.headers,'x-buoy-test-time':String(instant)}}))})
  const events=(day,rows)=>rows.flatMap(row=>Array.from({length:users(row)},(_,u)=>u)
   .filter(u=>u<users(row)-(row.drop??0)||day<shift(days[0],-7))
   .map(u=>({type:'track',messageId:[row.id,u,day].join(':'),userId:row.id+'-u'+u,groupId:row.id,event:'Rota published',timestamp:day+'T05:00:00.000Z'})))
  const send=async rows=>{for(let i=0;i<rows.length;i+=500)await sdk.batch(rows.slice(i,i+500))}
  const people={}
  const support=(urgent,open=urgent)=>({observedAt:new Date(instant).toISOString().slice(0,10),reference:'Desk export',openTickets:open,urgentTickets:urgent})
  const pairs=[]
  for(const row of customers){
   const {id,name,end,arr,contact,urgent=0,overdue}=row
   await api('/accounts','POST',{id,name,renewalDate:end,noticeDays:30,renewalEvidence:'Signed order '+id,support:support(urgent,urgent+1),
    billing:{observedAt:days[0],reference:'INV-'+id,currency:'USD',totalMinor:arr,creditsMinor:0,allocatedMinor:overdue?0:arr,dueDate:'2053-12-20'}})
   people[id]=(await api('/customer-people','POST',{kind:'contact',name:contact,accountIds:[id],source:'Customer directory'})).id
   for(let u=0;u<users(row);u++){
    const user=await api('/customer-people','POST',{kind:'user',name:name+' user '+(u+1),accountIds:[id],source:'Product directory'})
    pairs.push({sourceId:source.id,userId:id+'-u'+u,groupId:id,accountId:id,personId:user.id})
   }
  }
  for(const mapping of pairs){
   const {fingerprint}=await api('/usage/mappings/preview','POST',mapping)
   await api('/usage/mappings','POST',{...mapping,fingerprint})
  }
  for(const {id,end,arr,seats=8} of customers){
   await api('/accounts/'+id+'/owner','PUT',{ownerId:owner})
   await api('/adoption/seats','PUT',{accountId:id,seats,reference:'Signed order',observedAt:days[0],staleDays:30})
   const {account}=await api('/accounts/'+id+'/hierarchy')
   await api('/accounts/'+id+'/hierarchy','PUT',{revision:account.revision,parentId:null,kind:'account',accountExecutiveId:null,executiveSponsorId:null,supportOwnerId:null,
    stakeholders:[{personId:people[id],roles:['champion']}],source:'Customer directory'})
   const {account:{revision}}=await api('/accounts/'+id+'/hierarchy')
   await api('/accounts/'+id+'/contract','POST',{revision,contract:{currency:'USD',contractStart:shift(end,-364),contractEnd:end,
    source:{confirmedOn:shift(end,-370),reference:'Signed order '+id},lines:[{product:'Rostering',quantity:seats,amountMinor:arr,frequency:'annual',entitlements:'Standard'}]}})
  }
  for(let n=-20;n<=0;n++)await send(events(shift(days[0],n),customers))
  await api('/adoption/consumers','POST',{name:'Weekly use down 30% or more',scope:'account',metric:'adoption.weeklyChange',op:'lte',value:-0.3,health:true,alert:true,enabled:true})
  await api('/adoption/consumers','POST',{name:'Seats 90% used',scope:'account',metric:'adoption.current.utilization',op:'gte',value:0.9,health:false,alert:true,enabled:true})
  // The seat alert reads the store's own clock, so Marram's users also publish on the real day.
  const real=new Date().toISOString()
  await send(events(real.slice(0,10),customers.filter(row=>row.seats)).map(event=>({...event,messageId:'today:'+event.userId,timestamp:real})))
  await app.scheduled('0 * * * *',instant)
  return {...app,at,people,owner,state,support,
   morning:async day=>{await at(day,5);await send(events(day,customers));await at(day);await app.scheduled('0 * * * *',instant)},
   edit:async(id,fields)=>{
    const {name,renewalDate,noticeDays,renewalEvidence,billing,support,revision}=(await state()).accounts.find(a=>a.id===id)
    return api('/accounts/'+id,'PUT',{name,renewalDate,noticeDays,renewalEvidence,billing,support,revision,...fields})
   }}
 }catch(error){await app.close();throw error}
}
assert.equal(book.length,60)
