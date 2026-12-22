import assert from 'node:assert/strict'
import {pairedWorker} from './cohort-journey.mjs'
import {code,content} from './retention-fixture.mjs'

// An agent carries what another billing tool shows through the integration API,
// works the signals through its signed door, and wins only what billing shows.
export async function billingEvidenceJourney(){
 let instant=Date.parse('2054-01-04T12:00:00Z')
 const app=await pairedWorker({clock:()=>instant}),{api}=app
 const key=()=>crypto.randomUUID(),refused=answer=>(answer.error?.data??answer.result?._meta?.['com.runeditrun/error'])
 try{
  const {token}=await api('/v1/tokens','POST',{label:'Billing carrier',scopes:['accounts.read','accounts.write'],accountScope:'all',requestsPerMinute:600,expiresDays:30})
  const v1=async(path,method='GET',body,status=200)=>{
   const response=await app.dispatch(new Request(app.origin+'/api/buoy/v1/accounts/'+path,{method,headers:{authorization:'Bearer '+token,'x-buoy-test-time':String(instant),'content-type':'application/json','idempotency-key':key()},...(body?{body:JSON.stringify(body)}:{})}))
   assert.equal(response.status,status,await response.clone().text())
   return response.json()
  }
  const carry=async(id,changes,status)=>{const {migrationHealth:_health,migrationJourneys:_journeys,...account}=await v1(id);return v1(id,'PUT',{...account,...changes},status)}
  const inspect=async accountId=>content(await app.call('buoy.account.inspect',{accountId}))
  const task=async(accountId,title)=>app.call('buoy.task.create',{accountId,accountRevision:(await inspect(accountId)).revision,title,dueDate:'2054-01-06',idempotency_key:key()})
  const observedAt='2054-01-04'
  const subscription={observedAt,reference:'Subscription S-1',currency:'USD',arrMinor:1200000,termStart:'2053-01-09',termEnd:'2054-01-09'}
  const invoice={observedAt,reference:'Invoice I-1',currency:'USD',totalMinor:100000,creditsMinor:0,allocatedMinor:0,dueDate:'2054-02-03'}
  const support={observedAt,reference:'Queue',openTickets:0,urgentTickets:0}
  await api('/accounts','POST',{id:'card',name:'Card',renewalDate:'2054-06-01',noticeDays:30,renewalEvidence:'Terms',billing:invoice,support})
  await api('/accounts','POST',{id:'term',name:'Term',renewalDate:'2054-01-09',noticeDays:7,renewalEvidence:'Terms',billing:invoice,support})

  // Without a signal the refusal names what is missing. A failed payment is one before its invoice is due.
  const early=await task('card','Ask for a new card')
  assert.equal(code(early),'native_conflict');assert.match(refused(early).next,/at-risk signal.*subscription, support or sentiment evidence/)
  await carry('card',{billing:{...invoice,failedPayment:{on:observedAt,reason:'insufficient_funds'}}})
  const failed=await inspect('card')
  assert.equal(failed.health.status,'at-risk');assert.match(failed.health.reasons[0],/^Payment failed .*insufficient_funds.*USD 1000\.00 open in Invoice I-1/)
  assert.equal(code(await task('card','Ask for a new card')),undefined)

  // A client or staff form that does not know the new facts cannot erase them; payment ends the signal.
  await carry('card',{subscription:{...subscription,change:{on:'2054-01-05',fromArrMinor:2400000}}})
  await api('/accounts/card','PUT',{revision:(await v1('card')).revision,name:'Card',renewalDate:'2054-06-01',noticeDays:30,renewalEvidence:'Terms',billing:invoice,support})
  assert.equal((await inspect('card')).health.reasons.length,2)
  await carry('card',{billing:{...invoice,allocatedMinor:100000}})
  assert.match((await inspect('card')).health.reasons.join(' '),/^Subscription reduced from USD 24000\.00 a year to USD 12000\.00/)
  await carry('card',{subscription:{...subscription,endsOn:'2054-01-09'}})
  assert.match((await inspect('card')).health.reasons.join(' '),/^Subscription cancelled: USD 12000\.00 a year ends/)
  await carry('card',{subscription:null})
  assert.equal((await inspect('card')).health.status,'healthy')
  await carry('card',{subscription:{...subscription,termEnd:'2053-01-01'}},400)

  // A person approves the renewal on the customer's word. Reports wait for billing.
  await api('/accounts/term/contract','POST',{revision:(await v1('term')).revision,contract:{currency:'USD',contractStart:'2053-01-09',contractEnd:'2054-01-09',
   lines:[{product:'Seats',quantity:1,amountMinor:1200000,frequency:'annual',entitlements:'One'}],source:{reference:'Order',confirmedOn:'2053-01-09'}}})
  await carry('term',{subscription})
  const renewal=(await api('/renewals')).records.find(row=>row.accountId==='term')
  const proposal=content(await app.call('buoy.renewal.prepare',{accountId:'term',idempotency_key:key(),payload:{outcome:'renewed',reason:'Said yes',evidence:'Call',renewalId:renewal.id,resultArrMinor:1200000}}))
  await api('/proposals/'+proposal.id+'/approve','POST',{})
  const window={from:'2054-01-01',to:'2054-02-01'}
  const counted=async()=>{
   const forecast=(await api('/renewals/forecast?period=month&start=2054-01-01')).records[0]
   const retention=content(await app.call('buoy.renewals.retention',window)).rows[0]
   const cohort=content(await app.call('buoy.renewals.list',{cohort:{metric:'renewals',...window}})).cohort
   return [(await inspect('term')).decisions[0].billing.status,forecast.actualNativeMinor,retention.bucket,retention.gaps.includes('billing_not_confirmed'),cohort.numerator]
  }
  assert.deepEqual(await counted(),['awaiting',null,'unresolved',true,0])
  await carry('term',{subscription:{...subscription,endsOn:'2054-01-09'}})
  assert.deepEqual(await counted(),['contradicted',null,'unresolved',true,0])
  // A new term announced ahead of its start is not a renewal yet.
  const next={...subscription,termStart:'2054-01-09',termEnd:'2055-01-09'}
  await carry('term',{subscription:next})
  assert.equal((await counted())[0],'awaiting')
  instant=Date.parse('2054-01-09T12:00:00Z');await app.refresh()
  await carry('term',{subscription:{...next,observedAt:'2054-01-09'}})
  assert.deepEqual(await counted(),['confirmed',1200000,'retained',false,1])
  const page=await app.request('/app/accounts/term',{cookie:app.cookie})
  assert.match(await page.text(),/Billing: the new term is shown/)
 }finally{await app.close()}
}
