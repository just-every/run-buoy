import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {cp,mkdir,mkdtemp,readFile,readdir,rm,symlink} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {playConfig,playFixture} from './play-fixture.mjs'

const root=resolve('.'),cache=join(root,'.cache')
await mkdir(cache,{recursive:true})
const parent=await mkdtemp(join(cache,'nps-portable-'))
const excluded=new Set(['node_modules','.git','.wrangler','.rer','.seed','.cache','.tanstack','exports','test-results'])
async function checkout(name){
 const target=join(parent,name)
 await mkdir(target)
 for(const entry of await readdir(root)){
  if(excluded.has(entry)||entry.startsWith('.env')||entry.startsWith('.dev.vars'))continue
  await cp(join(root,entry),join(target,entry),{recursive:true})
 }
 await symlink(join(root,'node_modules'),join(target,'node_modules'),'dir')
 return target
}
async function transfer(cwd,...args){
 const env={...process.env,CI:'true',WRANGLER_SEND_METRICS:'false'}
 delete env.RER_LOCAL_OPERATION
 delete env.RER_ONBOARDING_PROCESS_OWNER
 const child=spawn(process.execPath,[join(root,'node_modules/@runeditrun/rer/bin/rer.mjs'),...args],{cwd,env,stdio:['ignore','pipe','pipe']})
 let output=''
 for(const pipe of [child.stdout,child.stderr])pipe.on('data',chunk=>output+=chunk)
 const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve)})
 assert.equal(code,0,output.replace(/RER_OPEN[^\n]*|token=[^\s"&<>]+/g,'[private]').slice(-3000))
}
async function archiveRows(path){
 const records=(await readFile(path,'utf8')).trim().split('\n').map(line=>JSON.parse(line))
 return records.filter(record=>record.kind==='part').flatMap(record=>record.items).filter(item=>item.kind==='row')
}
const local=root=>playFixture({
 root,secure:false,bindings:()=>({MAIL_PROVIDER:'development'}),
 persistenceDirectory:join(root,'.wrangler/state'),keepPersistence:true,
})
let app
try{
 const source=await checkout('source'),destination=await checkout('destination'),archive=join(parent,'buoy.rer')
 const fixture=await local(source)
 app=fixture.app
 const accountId=await fixture.create('portable-nps'),contact=await fixture.api('/customer-people','POST',{kind:'contact',name:'Portable survey contact',accountIds:[accountId],source:'Confirmed contact directory'})
 const book=await fixture.api('/playbooks','POST',{config:playConfig(fixture.ownerId)})
 const door='/accounts/'+accountId+'/nps-invitations',input={personId:contact.id,email:'portable-nps@example.test',playbookId:book.id}
 const invitation=await fixture.api(door,'POST',input)
 const [{path}]=(await fixture.api(door)).messages
 const reply=await app.dispatch(new Request(app.origin+path,{method:'POST',headers:{origin:app.origin,'content-type':'application/x-www-form-urlencoded'},body:'score=3'}))
 assert.equal(reply.status,200)
 const before=(await fixture.api('/surveys')).responses
 assert.equal(before.length,1)
 await app.close()
 app=undefined
 await transfer(source,'export','--output',archive)
 const rows=await archiveRows(archive)
 assert.ok(!rows.some(item=>['buoy_nps_reply_keys','rer_mail_development_outbox'].includes(item.table)))
 const invitationRows=items=>items.filter(item=>item.table==='buoy_nps_invitations').map(item=>item.row)
 assert.deepEqual(invitationRows(rows),[{
  id:invitation.id,account_id:accountId,person_id:contact.id,playbook_id:book.id,playbook_revision:book.revision,sent_at:Date.parse(invitation.sentAt),
 }])
 await transfer(destination,'import','--input',archive,'--yes')
 const restored=await local(destination)
 app=restored.app
 assert.deepEqual((await restored.api('/surveys')).responses,before)
 assert.deepEqual((await restored.api(door)).messages,[])
 assert.equal((await app.request(path)).status,404)
 const response=await app.request('/api/buoy'+door,{method:'POST',body:input,cookie:app.cookie})
 assert.equal(response.status,409)
 assert.match((await response.json()).error,/within 90 days/)
 await app.close()
 app=undefined
 const restoredArchive=join(parent,'restored.rer')
 await transfer(destination,'export','--output',restoredArchive)
 assert.deepEqual(invitationRows(await archiveRows(restoredArchive)),invitationRows(rows))
}finally{
 await app?.close()
 await rm(parent,{recursive:true,force:true})
}
console.log('Local NPS response and send history restored through the CLI without reply authority or outbox mail.')
