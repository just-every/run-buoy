import assert from 'node:assert/strict'
import {readdir,readFile,realpath} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {join,resolve} from 'node:path'

// A fresh workerd process with only the emitted modules and retained D1.
export async function restartedWorker(directory,origin,trust,run){
 const {Miniflare,convertV4MiniflareOptions}=createRequire(await realpath('node_modules/wrangler/package.json'))('miniflare')
 const config=JSON.parse(await readFile('dist/server/wrangler.json','utf8')),db=config.d1_databases.find(d=>d.binding==='DB')
 const mf=new Miniflare({...convertV4MiniflareOptions({
  host:'127.0.0.1',port:Number(new URL(origin).port),https:true,modulesRoot:resolve('dist/server'),compatibilityDate:config.compatibility_date,compatibilityFlags:config.compatibility_flags,
  modules:[config.main,...(await readdir('dist/server/assets')).filter(f=>f.endsWith('.js')).map(f=>'assets/'+f)].map(file=>({type:'ESModule',path:resolve('dist/server',file)})),
  d1Databases:{DB:db.preview_database_id??db.database_id??db.binding},bindings:{...trust,AUTH_ORIGIN:origin,OWNER_EMAIL:'owner@example.test',MAIL_PROVIDER:'none',SESSION_SECRET:crypto.randomUUID()},
  outboundService:()=>assert.fail('Unexpected outbound call after restart'),
 }),resourcePersistencePath:join(directory,'state')})
 try{return await run(mf)}finally{await mf.dispose()}
}
