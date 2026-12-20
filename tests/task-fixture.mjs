import assert from 'node:assert/strict'

export const create='buoy.task.create',complete='buoy.task.complete',key=()=>crypto.randomUUID()
export const code=r=>r.error?.data?.code??r.result?._meta?.['com.runeditrun/error']?.code
export const dueDate=new Date().toISOString().slice(0,10),title='Private incident check'
export function content(r,policy='autonomous'){
 assert.equal(code(r),undefined)
 assert.equal(r.result._meta['com.runeditrun/decision'].disposition,policy)
 return r.result.structuredContent
}
export const account=id=>({id,name:id,renewalDate:dueDate,noticeDays:7,renewalEvidence:'Synthetic order',billing:null,
 support:{observedAt:dueDate,reference:'Synthetic incident',openTickets:2,urgentTickets:1}})
export const finish=(view,taskId)=>({accountId:view.id,accountRevision:view.revision,taskId,
 outcome:'Triaged internally',evidence:'Internal note E-12',idempotency_key:key()})
export const inspect=async(app,accountId)=>content(await app.call('buoy.account.inspect',{accountId},'account.inspect task.complete'))
export const open=async(app,view)=>content(await app.call(create,{accountId:view.id,accountRevision:view.revision,title,dueDate,idempotency_key:key()}))
export const rpc=(name,args,token)=>({method:'POST',token,headers:{'MCP-Protocol-Version':'2025-11-25','Mcp-Method':'tools/call','Mcp-Name':name},
 body:{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}}})
