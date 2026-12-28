import assert from 'node:assert/strict'
import {pairedWorker} from './cohort-journey.mjs'
import {code,content,fixture,rpc} from './retention-fixture.mjs'

const name='buoy.renewals.list',cohort={metric:'notice_days',from:'2054-01-20',to:'2054-02-03'}

async function timingForm(app,selected){
 const response=await app.request('/app',{cookie:app.cookie})
 assert.equal(response.status,200)
 const cover=(await response.text()).match(/<details\b[^>]*\bid="task-cover"[^>]*>(.*?)<\/details>/s)?.[1]
 const form=cover?.match(/<form\b[^>]*\bid="task-timing"[^>]*>.*?<\/form>/s)?.[0]
 assert.ok(form)
 assert.match(form,/^<form\b[^>]*\bmethod="post"/i)
 assert.match(form,/^<form\b[^>]*\baction="\/app"/)
 assert.match(form,/<button\b[^>]*\btype="submit"[^>]*>/)
 const select=form.match(/<select\b[^>]*\bname="noticeMail"[^>]*>(.*?)<\/select>/s)?.[1]
 assert.ok(select)
 const options=[...select.matchAll(/<option\b[^>]*\bvalue="([^"]+)"[^>]*>/g)]
 assert.deepEqual(options.map(([,value])=>value).sort(),['off','on'])
 assert.deepEqual(options.filter(([tag])=>/\sselected\b/.test(tag)).map(([,value])=>value),[selected])
 const body=new URLSearchParams()
 for(const [,key,value] of form.matchAll(/<input\b[^>]*\bname="([^"]+)"[^>]*\bvalue="([^"]*)"[^>]*>/g))body.set(key,value)
 assert.equal(body.get('action'),'task-timing')
 return body
}

// Start at the fixture's UTC today. Only the owner uses the existing form. No job runs.
export async function noticeBeforeImportJourney(){
 for(const mailSink of [false,true]){
  const app=await pairedWorker({mailSink}),{api,call,read}=app
  try{
   assert.deepEqual(content(await call(name,{})),{accounts:[]})
   const check=async enabled=>{
    const result=await read(name,cohort)
    assert.deepEqual([result.coverage,result.omitted,result.noticeMail,result.mailConfigured],['complete',0,enabled,mailSink])
    return result.rows
   }
   assert.deepEqual(await check(true),[])
   const denied=await call(name,{cohort},'workspace.snapshot')
   assert.equal(code(denied),'insufficient_scope')
   assert.equal(denied.result?.structuredContent,undefined)

   const {tools}=(await rpc(app,await app.signed('renewals.list'),'tools/list',{})).result
   const schema=tools.find(tool=>tool.name===name).outputSchema.oneOf
    .map(output=>output.properties.cohort).find(item=>item?.properties.metric.const==='notice_days')
   for(const key of ['noticeMail','mailConfigured']){
    assert.ok(schema.required.includes(key))
    assert.equal(schema.properties[key].type,'boolean')
   }

   const pause=async()=>{
    const body=await timingForm(app,'on')
    body.set('noticeMail','off')
    const saved=await app.dispatch(new Request(app.origin+'/app',{method:'POST',headers:{origin:app.origin,cookie:app.cookie},body}))
    assert.equal(saved.status,303)
    await timingForm(app,'off')
   }
   // An unconfigured mail service still needs an explicit pause before move-in.
   if(!mailSink){
    await pause()
    assert.deepEqual(await check(false),[])
   }
   const {account,term}=fixture(api)
   await account('ferry','2054-02-01')
   await term('ferry','2054-02-01',120000,{start:'2053-02-02'})
   if(mailSink){
    const [eligible]=await check(true)
    assert.deepEqual([eligible.accountId,eligible.day,eligible.daysLeft,eligible.goesTo,eligible.told],['ferry','2054-01-25',5,'Harbour CS owner',[]])
    await pause()
   }
   const rows=await check(false)
   assert.deepEqual(rows.map(r=>[r.accountId,r.day,r.daysLeft,r.goesTo,r.told]),[
    ['ferry','2054-01-25',5,null,[]],
   ])
   assert.ok(rows[0].why?.trim())
   // A damaged setting in this disposable installation cannot stand for Off.
   await app.db.prepare("UPDATE buoy_settings SET value=json_set(value,'$.noticeMail',NULL) WHERE key='tasks'").run()
   const unavailable=await call(name,{cohort})
   assert.equal(code(unavailable),'read_failure')
   assert.equal(unavailable.result?.structuredContent,undefined)
   assert.deepEqual(app.outbound,[])
  }finally{await app.close()}
 }
}

if(import.meta.main)await noticeBeforeImportJourney()
