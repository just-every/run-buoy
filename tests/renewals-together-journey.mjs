import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'

const plain=html=>html.replace(/&(amp|lt|gt|quot|#39);/g,(_,name)=>({amp:'&',lt:'<',gt:'>',quot:'"','#39':"'"})[name])
const path='/app/renewals/together'

/** The owner reads several prepared answers or offers on one page and says yes to those they tick. */
export async function renewalsTogether(lab){
 const {app,api,mails,relay,time,ask,read,customer,settings}=lab,day=n=>new Date(time.now+n*86400000).toISOString().slice(0,10)
 const records=async()=>(await api('/renewals')).records,of=async({id})=>(await records()).find(r=>r.id===id)
 const get=async query=>(await app.dispatch(new Request(app.origin+path+(query??''),{headers:{cookie:app.cookie}}))).text()
 const boxes=html=>[...html.matchAll(/<input type="checkbox" name="(yes:\d+)" value="([^"]*)"([^>]*)>/g)].map(([,name,value,rest])=>({name,value:plain(value),item:JSON.parse(plain(value)),rest}))
 const box=(html,{id})=>boxes(html).filter(b=>b.item.renewalId===id)
 const press=async(ticked,query='')=>{
  const answer=await app.dispatch(new Request(app.origin+path+query,{method:'POST',headers:{cookie:app.cookie,origin:app.origin,'content-type':'application/x-www-form-urlencoded'},
   body:new URLSearchParams([['action','renewals-together'],...ticked.map(({name,value})=>[name,value])])}))
  return {status:answer.status,html:await answer.text()}
 }
 const together=async items=>(await api('/renewals/together','POST',{items})).results
 const told=(html,name)=>plain(html.match(/id="together-results".*?<\/section>/s)?.[0]??'').match(new RegExp('<strong>([^<:]+): <a [^>]+>Lab '+name+'</a>'))?.[1]
 const answer=(at,outcome='renewed',resultArrMinor=12000)=>({accountId:at.accountId,payload:{renewalId:at.id,outcome,resultArrMinor,reason:'They said so',evidence:'Letter of '+at.accountId}})
 const propose=(...args)=>api('/proposals','POST',{...answer(...args),kind:'renewal'})
 const agent=async(...args)=>(await ask('tools/call',{name:'buoy.renewal.prepare',arguments:{...answer(...args),idempotency_key:randomUUID()}},'renewal.prepare')).result.structuredContent
 const waiting=await of((await api('/state')).proposals.filter(p=>p.status==='prepared').map(p=>({id:p.payload.renewalId}))[0]??{})

 const at={}
 for(const [index,name] of ['stays','leaves','moved','anew','twins','later'].entries())at[name]=await customer('t-'+name,undefined,50+index,false)
 const {stays,leaves,moved,anew,twins,later}=at
 for(const one of [stays,moved,twins,later])await propose(one)
 await propose(twins,'renewed-with-expansion',15000);await propose(leaves,'churned',0)
 const first=await agent(anew)
 const page=await get(),shown=plain(page),before=await records()
 // Read before the yes: who, what, the price, the dates, what waits twice, and nothing chosen in advance.
 for(const part of ['Lab t-stays','Lab t-leaves','Lab t-anew','$120 a year','Evidence: Letter of t-leaves','Two answers of this customer wait here'])assert.ok(shown.includes(part),part)
 assert.equal(boxes(page).length,7+(waiting?1:0))
 assert.ok(boxes(page).every(b=>!/checked/.test(b.rest))&&!/<form id="together"[^>]*data-draft/.test(page),'Nothing is ticked in advance, nor kept as a draft')
 const none=await press([])
 assert.ok(none.status>=400&&plain(none.html).includes('Nothing was ticked'))
 assert.deepEqual(await records(),before)

 // One of them changes, one is prepared anew, one customer has two answers. The others go through.
 const {revision}=await of(moved)
 await api('/renewals/'+moved.id+'/paperwork','PUT',{revision,item:'noticeDays',value:30,reference:'Clause 4'})
 await agent(anew,'churned',0)
 const ticks=[stays,leaves,moved,anew,twins].flatMap(one=>box(page,one)),done=await press(ticks)
 assert.equal(done.status,200)
 assert.deepEqual(['t-stays','t-leaves','t-moved','t-anew'].map(name=>told(done.html,name)),['Done','Done','Not approved','Not approved'])
 const kept=await Promise.all([stays,leaves,moved,anew,twins,later].map(of))
 assert.deepEqual(kept.map(r=>r.outcome),['renewed','churned',null,null,kept[4].outcome,null],'Only what was read and ticked is recorded')
 assert.ok(['renewed','renewed-with-expansion'].includes(kept[4].outcome))
 const {decisions}=await api('/state'),ours=decisions.filter(d=>d.accountId.startsWith('t-'))
 assert.deepEqual(ours.map(d=>d.accountId).sort(),['t-leaves','t-stays','t-twins'],'Each keeps its own decision')
 // The page behind the answer shows what is open now: the new draft of the agent, not the withdrawn one.
 assert.ok(box(done.html,anew)[0].item.proposalId!==first.id&&!box(done.html,stays).length)
 assert.ok(/id="together-outdated".*Lab t-moved/s.test(done.html))
 // The same press again does nothing twice, and a yes to a page that is out of date is none.
 const again=await together(ticks.map(b=>b.item))
 assert.deepEqual(again.map(r=>r.status),['already','already','changed','changed',...again.slice(4).map(r=>r.status)])
 assert.deepEqual(again.slice(4).map(r=>r.status).sort(),['already','changed'])
 const [last]=box(page,later).map(b=>b.item)
 assert.equal((await together([{...last,seal:'0'}]))[0].status,'changed')
 const twice=(await Promise.all([together([last]),together([last])])).flat().map(r=>r.status).sort()
 assert.ok(twice.includes('done')&&twice.filter(s=>s==='done').length===1&&!twice.includes('changed'),twice.join())
 const decided=async()=>(await api('/state')).decisions.filter(d=>d.accountId.startsWith('t-')).length
 assert.equal(await decided(),4)

 // A press that runs out of queries after the first names what is approved and what is not. The same press again does the rest, once.
 const many=[]
 for(const [index,name] of ['one','two','three'].entries()){many.push(await customer('t-cut-'+name,undefined,70+index,false));await propose(many.at(-1))}
 const limited=await get(),all=many.flatMap(one=>box(limited,one)),states=html=>['one','two','three'].map(name=>told(html,'t-cut-'+name))
 await app.db.prepare("CREATE TRIGGER lab_limit BEFORE INSERT ON buoy_decisions WHEN EXISTS(SELECT 1 FROM buoy_decisions WHERE account_id LIKE 't-cut-%') BEGIN SELECT RAISE(ABORT,'Too many API requests by single Worker invocation.');END").run()
 const cut=await press(all)
 assert.deepEqual([cut.status,states(cut.html),await decided()],[200,['Done','Not approved','Not approved'],5])
 await app.db.prepare('DROP TRIGGER lab_limit').run()
 assert.deepEqual([states((await press(all)).html),await decided()],[['Already there','Done','Done'],7])

 // Offers come by one link: each group is what the link of one renewal carries. A letter among them is read word by word.
 await settings({templates:{'check-in':{subject:'Your renewal',body:'Hello {{contact.name}}, {{offer.quantities}}: {{offer.price}} from {{offer.start}}.'}}})
 const offered={}
 for(const [index,name] of ['plain','letter','refused','typo'].entries())offered[name]=await customer('o-'+name,undefined,60+index,false)
 const group=async(one,extra={})=>new URLSearchParams({renewal:one.id,revision:(await of(one)).revision,amountMinor:'13000',frequency:'annual',months:'12',reference:'Same plan',...extra}).toString()
 const letter=one=>group(one,{name:'Ada '+one.accountId,email:one.accountId+'@customer.example.test',template:'check-in',source:'Asked on the phone'})
 const query='?'+[await group(offered.plain,{frequency:'monthly',amountMinor:'1100'}),await letter(offered.letter),await letter(offered.refused),await group(offered.typo,{amountMinor:'much'})].join('&')
 assert.equal((await read(offered.plain.id)).permit.together,app.origin+path,'The agent is told where to join them')
 const offers=await get(query),words=plain(offers),sent=mails.length
 for(const part of ['Lab o-plain','Each month: $11','$132 for 12 months','Ada o-letter','o-letter@customer.example.test','Asked on the phone','1 × Service: 130 USD from '+day(61+1),'Lab o-typo'])assert.ok(words.includes(part),part)
 assert.deepEqual([boxes(offers).length,box(offers,offered.typo).length,mails.length],[3,0,sent])
 assert.ok(!(await Promise.all(Object.values(offered).map(of))).some(r=>r.offer),'Reading saves nothing')
 // The mail service refuses one. Its offer stands, the page says that nothing went out, and the others are not held up.
 relay.answer=({to})=>to.startsWith('o-refused')?Response.json({},{status:401}):Response.json({messageId:'<t@relay.example.test>'},{status:202})
 const yes=await press(boxes(offers),query)
 assert.ok(/<section[^>]* data-answer/.test(yes.html),'The answer takes the focus')
 assert.deepEqual(['o-plain','o-letter','o-refused'].map(name=>told(yes.html,name)),['Done','Done','Look at this one'])
 assert.deepEqual((await Promise.all(Object.values(offered).map(of))).map(r=>r.offer?.termMinor??null),[13200,13000,13000,null])
 const received=()=>mails.filter(m=>m.to==='o-letter@customer.example.test').length
 assert.equal(received(),1)
 const eleven=await app.dispatch(new Request(app.origin+'/api/buoy/renewals/together',{method:'POST',headers:{cookie:app.cookie,origin:app.origin,'content-type':'application/json'},body:JSON.stringify({items:Array(11).fill(box(offers,offered.letter)[0].item)})}))
 assert.ok(eleven.status===400&&(await eleven.text()).includes('1 to 10 at a time'),'Messages keep one press within the limits of one request')
 const repeated=await together(boxes(offers).map(b=>b.item))
 assert.deepEqual(repeated.slice(0,2).map(r=>r.status),['already','already'])
 assert.deepEqual([received(),(await read(offered.letter.id)).delivery.status],[1,'accepted'])
 relay.answer=()=>Response.json({messageId:'<n@relay.example.test>'},{status:202})
 time.now+=1000
}
