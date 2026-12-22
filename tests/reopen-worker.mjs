import {randomUUID} from 'node:crypto'
import {readdir,readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {join} from 'node:path'

/** Start a built Worker again over a closed installation's store, on the same
 * origin, with exactly the bindings given. */
export async function reopenWorker({root,origin,directory,bindings,outboundService}){
 const {Miniflare,convertV4MiniflareOptions}=createRequire(createRequire(join(root,'package.json')).resolve('wrangler/package.json'))('miniflare')
 const server=join(root,'dist/server'),config=JSON.parse(await readFile(join(server,'wrangler.json'),'utf8')),db=config.d1_databases.find(d=>d.binding==='DB')
 const files=[config.main,...(await readdir(join(server,'assets'))).filter(f=>f.endsWith('.js')).map(f=>'assets/'+f)]
 const mf=new Miniflare({...convertV4MiniflareOptions({
  host:'127.0.0.1',port:Number(new URL(origin).port),https:true,modulesRoot:server,
  modules:files.map(file=>({type:'ESModule',path:join(server,file)})),
  compatibilityDate:config.compatibility_date,compatibilityFlags:config.compatibility_flags,
  d1Databases:{DB:db.preview_database_id??db.database_id??db.binding},
  bindings:{AUTH_LOCAL:'false',OWNER_EMAIL:'owner@example.test',SETUP_TOKEN:randomUUID(),...bindings,AUTH_ORIGIN:origin},
  outboundService,
 }),resourcePersistencePath:join(directory,'state')})
 const request=(path,{method='GET',body,token,cookie,headers}={})=>mf.dispatchFetch(origin+path,{method,redirect:'manual',
  headers:{origin,...headers,...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{}),...(cookie?{cookie}:{})},
  ...(body?{body:JSON.stringify(body)}:{})})
 return {mf,request}
}
