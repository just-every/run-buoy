import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'

const keys={open:randomUUID()+randomUUID(),answered:randomUUID()+randomUUID()},hash=key=>createHash('sha256').update(key).digest('hex')
const asked=minute=>`2026-01-02T10:0${minute}:00.000Z`,note='Phoned the portable customer'
/** Two messages went out about one renewal of the closed source. One customer waits, and somebody dealt with the other. */
export const contactRequestRows=({renewal,personId})=>[
 ...Object.entries(keys).map(([id,key],index)=>`INSERT INTO buoy_outreach(id,${id==='open'?'renewal_id':'joined_id'},renewal_revision,template,requested_at,status,reply_hash,response,responded_at,contact_id)
  VALUES('portable-${id}','${renewal.id}','${renewal.revision}','check-in','2026-01-01T10:00:00.000Z','accepted','${hash(key)}','replied','${asked(index)}','${personId}')`),
 `INSERT INTO buoy_contact_answers(id,delivery_id,asked_at,account_id,contact_id,done,answered_by,answered_at)
  VALUES('portable-note','portable-answered','${asked(1)}','${renewal.accountId}','${personId}','${note}','person:portable:Portable colleague','${asked(2)}')`,
].map(sql=>sql.replace(/\s+/g,' ')).join('; ')

/** The archive carries both. The restored installation shows who still waits, and the links in the customers' mails still work. */
export async function assertContactRequests(call,running,rows,accountId){
 assert.equal(rows.find(item=>item.table==='buoy_contact_answers').row.done,note)
 const waiting=async()=>(await call('/contact-requests?accountId='+accountId)).requests.map(({id,askedAt})=>[id,askedAt])
 const press=async key=>{
  const response=await running.dispatch(new Request(running.origin+'/outreach/'+key,{method:'POST',headers:{origin:running.origin,'content-type':'application/x-www-form-urlencoded'},body:'response=replied'}))
  assert.equal(response.status,200)
 }
 const notes=async()=>assert.match(await (await running.request('/api/buoy/company-files/notes.csv',{cookie:running.cookie})).text(),new RegExp(note))
 assert.deepEqual(await waiting(),[['portable-open',asked(0)]],'EMAIL-002 a request that waits still waits after archive restore, and an answered one does not')
 await notes();await press(keys.open)
 assert.deepEqual(await waiting(),[['portable-open',asked(0)]],'A repeated press after restore makes no second request')
 await press(keys.answered)
 assert.deepEqual((await waiting()).map(([id])=>id),['portable-open','portable-answered'])
 await notes()
}
