import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {cp,mkdtemp,readFile,rm,symlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {startWorker} from './worker.mjs'

const root=resolve('.')
const parent=await mkdtemp(join(tmpdir(),'buoy-saltmarsh-'))
const archive=join(parent,'saltmarsh.rer')
const rer=join(root,'node_modules/@runeditrun/rer/bin/rer.mjs')
const example=async name=>JSON.parse(await readFile(join(root,'examples/saltmarsh-outdoor-co',name+'.json'),'utf8'))
const field=await example('fulfillment-program')
const review=await example('warehouse-review')
const view=await example('warehouse-view')

async function checkout(name){
 const dir=join(parent,name)
 const ignored=new Set(['node_modules','.git','.wrangler','.rer','.seed','.cache','.tanstack','exports','test-results'])
 await cp(root,dir,{recursive:true,filter:path=>{
  const top=path.slice(root.length+1).split('/')[0]
  return !ignored.has(top)&&!top.startsWith('.dev.vars')&&!top.startsWith('.env')
 }})
 await symlink(join(root,'node_modules'),join(dir,'node_modules'),'dir')
 return dir
}

function transfer(cwd,verb){
 const env={...process.env,CI:'true',WRANGLER_SEND_METRICS:'false'}
 delete env.RER_LOCAL_OPERATION
 delete env.RER_ONBOARDING_PROCESS_OWNER
 const args=verb==='export'?['--output',archive]:['--input',archive,'--yes']
 execFileSync(process.execPath,[rer,verb,...args],{cwd,env,stdio:'pipe'})
}

let app
const start=dir=>startWorker({root:dir,secure:true,persistenceDirectory:join(dir,'.wrangler/state'),keepPersistence:true})
const request=(path,method='GET',body,cookie=app.cookie)=>app.request('/api/buoy'+path,{method,body,cookie})
async function call(...args){
 const response=await request(...args)
 assert.ok(response.ok,'Unexpected HTTP status '+response.status+' from '+args[0])
 return response.json()
}
async function csv(id){
 const response=await request('/workspace/views/'+id+'/export.csv')
 assert.equal(response.status,200)
 return Buffer.from(await response.arrayBuffer())
}
const segmentState=async id=>(await call('/segments')).segments.find(s=>s.id===id)
const history=async()=>(await call('/fields')).history.filter(h=>h.key===field.key)
const fieldSource='Warehouse program register'
try{
 const source=await checkout('source'),destination=await checkout('restored')
 app=await start(source)
 await call('/fields','POST',field)
 const segment=await call('/segments','POST',review)
 const renews=new Date(Date.now()+40*86400000).toISOString().slice(0,10)
 const partners=[['pine-narrows','Pine Narrows Guide Service','Direct to outfitter'],['penobscot','Penobscot Trail Supply','Retail stockist']]
 for(const [id,name,program] of partners){
  await call('/accounts','POST',{id,name,renewalDate:renews,noticeDays:30,renewalEvidence:'Confirmed seasonal agreement',billing:null,support:null})
  const {revision}=(await call('/state')).accounts.find(account=>account.id===id)
  await call('/accounts/'+id+'/fields','PUT',{revision,values:{[field.key]:program},source:fieldSource})
 }
 const current=await segmentState(segment.id)
 assert.deepEqual(current.members.map(member=>member.accountId),['pine-narrows'])
 assert.equal(current.history.length,1)
 const [{proposalId,enteredAt}]=current.history
 const work=await call('/state')
 const proposal=work.proposals.find(item=>item.id===proposalId)
 assert.equal(proposal.status,'prepared')
 assert.equal(proposal.payload.title,review.playbook.title)
 assert.equal(proposal.payload.dueDate,new Date(Date.parse(enteredAt.slice(0,10))+2*86400000).toISOString().slice(0,10))
 assert.equal(work.tasks.filter(task=>task.proposalId===proposalId).length,0)
 await call('/proposals/'+proposalId+'/approve','POST',{})
 await call('/proposals/'+proposalId+'/approve','POST',{})
 const tasks=(await call('/state')).tasks.filter(task=>task.proposalId===proposalId)
 assert.equal(tasks.length,1)
 const fieldHistory=await history()
 assert.equal(fieldHistory.length,2)
 assert.ok(fieldHistory.every(entry=>entry.source===fieldSource))
 const {id}=await call('/workspace/views','POST',{view})
 const sourceCsv=await csv(id)
 const shared=await call('/workspace/views','POST',{view:{...view,name:'Shared partner fulfillment roster',shared:true}})
 const sharedDefinition=(await call('/workspace?view='+shared.id)).selected
 const expectedCsv=[
  '"Record ID","Record name","custom.fulfillment_program","renewalDate"',
  ...partners.toReversed().map(([id,name,program])=>`"${id}","${name}","${program}","${renews}"`),
  '',
 ].join('\r\n')
 assert.equal(sourceCsv.toString(),expectedCsv)
 const searchPath='/search?q='+encodeURIComponent('Direct to outfitter')
 assert.deepEqual((await call(searchPath)).results.filter(x=>x.kind==='account').map(x=>x.id),['pine-narrows'])
 const sourceOwner=app.cookie
 await app.close()
 app=undefined
 transfer(source,'export')
 transfer(destination,'import')
 app=await start(destination)
 assert.equal((await request('/state','GET',undefined,sourceOwner)).status,401)
 assert.deepEqual(await history(),fieldHistory)
 assert.deepEqual((await call('/fields')).definitions.find(definition=>definition.key===field.key),field)
 assert.deepEqual((await segmentState(segment.id)).history,current.history)
 assert.deepEqual((await call('/state')).tasks.filter(task=>task.proposalId===proposalId),tasks)
 assert.deepEqual((await call(searchPath)).results.filter(x=>x.kind==='account').map(x=>x.id),['pine-narrows'])
 assert.equal((await request('/workspace/views/'+id+'/export.csv')).status,404)
 assert.deepEqual((await call('/workspace?view='+shared.id)).selected,sharedDefinition)
 assert.deepEqual(await csv(shared.id),sourceCsv)
 const recreated=await call('/workspace/views','POST',{view})
 assert.deepEqual(await csv(recreated.id),sourceCsv)
 console.log('Saltmarsh archive round trip passed: exact field history, segment entry, approved task and recreated view CSV under a fresh owner.')
}finally{
 if(app)await app.close()
 await rm(parent,{recursive:true,force:true})
}
