import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import test from 'node:test'
import {entry,opportunity,paper,quarters,read} from './retention-book.mjs'

const group=(commitments,accounts=commitments)=>({commitments,accounts})
const bridge=n=>[n.currency,n.knownDue,n.dueArrMinor,n.comparable,n.resolvedDueArrMinor,
 n.retainedArrMinor,n.expansionArrMinor,n.contractionArrMinor,n.lostArrMinor,n.resultArrMinor,n.unresolvedArrMinor]
const dates=({rows})=>rows.map(r=>[r.accountId,r.dueOn,r.source?.id,r.renewalId,r.bucket,r.resultArrMinor])
const jan=entries=>read(entries,'2026-01-01','2026-02-01','2026-03-15')
const feb=entries=>read(entries,'2026-02-01','2026-03-01','2026-03-15')

test('An agreed result stays on its original date across a correction, a successor and a fresh process',()=>{
 const {first,again,following}=quarters()
 assert.deepEqual(first.counts.due,group(3))
 assert.deepEqual(first.counts.unresolved,group(1))
 assert.deepEqual(first.native.map(bridge),[
  ['EUR',1,60000,0,null,null,null,null,null,null,60000],
  ['USD',2,136000,2,136000,126000,24000,10000,0,150000,null],
 ])
 assert.deepEqual(dates(again),[
  ['Reed','2026-03-01','R1','renew-R1','contracted',30000],
  ['Clay','2026-03-31','C1','renew-C1','expanded',120000],
 ])
 assert.deepEqual(again.rows,first.rows.slice(1))
 assert.deepEqual(again.native,[first.native[1]])
 assert.deepEqual([again.counts.decidedByEnd,again.counts.decidedLater],[1,1])
 assert.equal(again.rows[1].timing,'after_end')
 assert.deepEqual(again.excluded.map(e=>[e.dueOn,e.renewalId,e.sourceId,e.replacementId]),[
  ['2026-02-28','renew-M1','M1','M2'],
 ])
 assert.deepEqual(dates(following),[
  ['Mint','2026-04-01','M2','renew-M2','unresolved',null],
  ['Clay','2026-06-30','C3',null,'unresolved',null],
 ])
 assert.deepEqual(following.native.map(bridge),[
  ['EUR',1,54000,0,null,null,null,null,null,null,54000],
  ['USD',1,120000,0,null,null,null,null,null,null,120000],
 ])
 assert.deepEqual(following.excluded.map(e=>[e.dueOn,e.reason,e.sourceId,e.replacementId]),[
  ['2026-04-30','superseded_date','C2','C1'],
 ])
 const [waiting,next]=following.rows
 assert.ok(waiting.gaps.includes('deferred'))
 assert.equal(waiting.outcome,null)
 assert.equal(waiting.approvedAt,null)
 assert.deepEqual(next.gaps,['no_opportunity','started_in_window'])
 const replay=JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',
  "import {quarters} from './tests/retention-book.mjs'; console.log(JSON.stringify(quarters()))"],{encoding:'utf8'}))
 assert.deepEqual(replay,{first,again,following})
})

test('A postponed answer follows the corrected term until one final decision, even with a duplicate',()=>{
 const old=paper('old','2025-02-01','2026-01-31',64000)
 const moved=paper('moved',old.start,'2026-02-08',80000,'2026-02-02')
 const wait=opportunity(old,'deferred',64000,'2026-01-29')
 const terms=[moved,old]
 for(const records of [[wait],[wait,opportunity(moved)]]){
  const book=[entry('Flint',terms,records)]
  const before=structuredClone(book)
  assert.deepEqual(jan(book).rows,[])
  const later=feb(book)
  assert.deepEqual([later.rows.length,later.rows[0].dueArrMinor,later.rows[0].resultArrMinor],[1,80000,null])
  assert.ok(later.rows[0].gaps.includes('deferred'))
  assert.deepEqual(book,before)
 }
 const won=opportunity(moved,'renewed-with-expansion',87000,'2026-03-02')
 const later=feb([entry('Flint',terms,[wait,won])])
 assert.deepEqual(later.native.map(bridge),[['USD',1,80000,1,80000,80000,7000,0,0,87000,null]])
 assert.equal(later.counts.decidedLater,1)
 assert.ok(!later.rows[0].gaps.includes('deferred'))
 assert.deepEqual(jan([entry('Flint',terms,[wait,won])]).rows,[])
 for(const incomplete of [{...wait,approvedAt:undefined},{...wait,evidence:''}]){
  const [row]=feb([entry('Flint',terms,[incomplete,opportunity(moved)])]).rows
  assert.ok(row.gaps.includes('unverified_decision'))
  assert.ok(!row.gaps.includes('deferred'))
  assert.equal(row.resultArrMinor,null)
 }
})

test('A repeated paper uses its corrected confirmation and cannot manufacture an opening difference',()=>{
 const first=paper('first','2025-02-01','2026-01-31',75000,'2025-12-20')
 const fixed=paper('fixed',first.start,first.end,81000,'2025-12-10',{reference:'first',recordedAt:'2026-01-02T12:00:00.000Z'})
 const retained=opportunity(fixed,'renewed',81000,'2026-01-30')
 const report=jan([entry('Spruce',[first,fixed],[retained])])
 assert.deepEqual([report.rows[0].opening.id,report.rows[0].source.id],['fixed','fixed'])
 assert.deepEqual([report.native[0].openingArrMinor,report.native[0].dueArrMinor],[81000,81000])
 const disputed=jan([entry('Spruce',[first,fixed],[opportunity(first,'renewed',75000,'2025-12-28')])])
 const [row]=disputed.rows
 assert.deepEqual([row.source.id,row.conflictingSource.id,row.approvedArrMinor,row.dueArrMinor,row.resultArrMinor],
  ['first','fixed',75000,null,null])
 assert.deepEqual(row.gaps,['conflicting_source'])
 assert.deepEqual(disputed.native.map(bridge),[['USD',0,null,0,null,null,null,null,null,null,null]])
})

test('Two terms can end the same day without sharing an answer, even when dates change back',()=>{
 const term=paper('P1','2025-03-01','2026-02-28',200000)
 const won=opportunity(term,'renewed-with-expansion',260000,'2026-03-03')
 const shorter=paper('P2',term.start,'2026-01-31',200000,'2026-03-05',{corrects:term.start})
 const next=paper('P3','2026-02-01',term.end,260000,'2026-03-07')
 const copy=paper('P4',next.start,next.end,260000,next.on,{reference:next.id,recordedAt:'2026-03-10T12:00:00.000Z'})
 const book=(papers,records=[won])=>[entry('Felt',papers,records)]
 const [original]=feb(book([term])).rows
 const papers=[copy,next,shorter,term]
 const pending=feb(book(papers))
 assert.deepEqual(pending.counts.due,group(2,1))
 assert.deepEqual(pending.rows[0],original)
 assert.deepEqual(dates(pending)[1],['Felt',term.end,'P4',null,'unresolved',null])
 assert.deepEqual(jan(book(papers)).rows,[])
 const renewed=feb(book(papers,[won,opportunity(copy,'renewed-with-contraction',220000,'2026-03-12')]))
 assert.deepEqual(renewed.counts.renewed,group(2,1))
 assert.deepEqual(renewed.native.map(bridge),[['USD',2,460000,2,460000,420000,60000,40000,0,480000,null]])
 // On another read of the original agreement the old dates return with a
 // different price, then with the price the decision actually approved.
 const disputed=paper('P5',term.start,term.end,205000,'2026-03-11',{corrects:term.start})
 const restored=paper('P6',term.start,term.end,200000,'2026-03-12',{corrects:term.start})
 const [held]=feb(book([disputed,shorter,term])).rows
 assert.deepEqual([held.renewalId,held.source.id,held.conflictingSource.id,held.resultArrMinor],['renew-P1','P1','P5',null])
 assert.deepEqual(feb(book([restored,disputed,shorter,term])).rows,[original])
})

test('Competing final records keep both original references, with no winner in either month',()=>{
 const old=paper('old','2025-02-01','2026-01-31',64000)
 const changed=paper('different',old.start,old.end,66000,'2026-01-20')
 const moved=paper('moved','2025-02-09','2026-02-08',80000,'2026-02-03',{corrects:old.start})
 const loss=opportunity(old,'churned',0,'2026-01-18')
 const won=opportunity(moved,'renewed',80000,'2026-02-06')
 const book=[entry('Flint',[moved,changed,old],[loss,won])]
 const first=jan(book),second=feb(book)
 assert.deepEqual(first.rows,[])
 assert.deepEqual(dates(second),[['Flint','2026-02-08','moved',null,'unresolved',null]])
 assert.ok(second.rows[0].gaps.includes('conflicting_decisions'))
 assert.deepEqual([first,second].flatMap(report=>report.excluded.map(e=>[e.dueOn,e.renewalId,e.reason,e.sourceId,e.replacementId])),[
  ['2026-01-31','renew-old','conflicting_decisions','old',null],
  ['2026-02-08','renew-moved','conflicting_decisions','moved',null],
 ])
 assert.deepEqual(second.native.map(bridge),[['USD',1,80000,0,null,null,null,null,null,null,80000]])
})

test('The guide’s seven due terms still reconcile in native units after a correction',()=>{
 // Confirmed ARR and outcomes from mixedBook in retention-fixture.mjs, at
 // the report input boundary. No account setup or signed calls.
 const start='2053-01-01',from='2053-12-01',to='2054-01-01',day='2054-01-20'
 const term=(id,end,amount)=>paper(id,start,'2053-12-'+end,amount)
 const repeat=term('first','01',1200),last=paper('last','2053-12-02','2053-12-31',400)
 const prior=term('prior','10',1600)
 const amended=paper('amended',start,prior.end,2000,'2053-12-02',{reference:prior.id})
 const less=term('less','11',1500),open=term('open','12',500),wait=term('wait','13',700)
 const euro=paper('euro',start,'2053-12-16',800,'2053-12-14',{currency:'EUR'})
 const right=paper('right',start,to,1900)
 const book=(growth,pending)=>[
  entry('repeat',[last,repeat],[opportunity(repeat,'renewed',1200,day),opportunity(last,'churned',0,day)]),
  entry('grow',growth,[opportunity(amended,'renewed-with-expansion',2600,day)]),
  entry('less',[less],[opportunity(less,'renewed-with-contraction',900,day)]),
  entry('open',[open],[opportunity(open)]),
  entry('wait',pending,[opportunity(wait,'deferred',700,day)]),
  entry('euro',[euro],[opportunity(euro,'renewed-with-expansion',900,day)]),
  entry('right',[right],[opportunity(right,'renewed',1900,day)]),
  entry('date-only',[],[],'2053-12-14'),
 ]
 const before=read(book([amended,prior],[wait]),from,to,day)
 assert.deepEqual(before.counts,{due:group(7,6),retained:group(1),expanded:group(2),contracted:group(1),
  lost:group(1),unresolved:group(2),renewed:group(4),decidedByEnd:0,decidedLater:5})
 assert.deepEqual(before.native.map(bridge),[
  ['EUR',1,800,1,800,800,100,0,0,900,null],
  ['USD',6,6300,4,5100,4100,600,600,400,4700,1200],
 ])
 assert.deepEqual(before.native.map(n=>[n.knownOpening,n.openingArrMinor]),[[0,null],[5,5500]])
 assert.deepEqual(before.rows.map(r=>r.dueOn.slice(-2)),['01','10','11','12','13','16','31'])
 assert.deepEqual([before.rows[1].opening.id,before.rows[1].source.id],['prior','amended'])
 assert.equal(before.missingHistoryAccounts,1)
 assert.deepEqual(before.excluded.map(e=>e.reason),['account_date_only'])
 const disputed=paper('disputed',start,prior.end,2200,'2053-12-09')
 const moved=paper('moved',start,'2054-01-30',700,'2053-12-14')
 const later=book([disputed,amended,prior],[moved,wait])
 const again=read(later,from,to,day),following=read(later,to,'2054-02-01',day)
 assert.deepEqual(again.native.map(bridge),[
  ['EUR',1,800,1,800,800,100,0,0,900,null],
  ['USD',4,3600,3,3100,2100,0,600,400,2100,500],
 ])
 assert.deepEqual(again.rows[1].gaps,['conflicting_source'])
 assert.deepEqual(again.rows[1].approvedArrMinor,2600)
 assert.deepEqual(following.native.map(bridge),[['USD',2,2600,1,1900,1900,0,0,0,1900,700]])
 assert.deepEqual(following.rows.map(r=>r.dueOn),['2054-01-01','2054-01-30'])
})

test('No opening, missing approval time and a measured zero mean different things',()=>{
 const early=paper('early','2025-02-01','2026-01-31',15000,'2025-02-01',{currency:'EUR'})
 const usd=paper('usd',early.start,early.end,16000,'2026-01-03')
 const lost=opportunity(usd,'churned',0,'2026-01-30')
 const current=paper('current','2025-01-10','2026-01-09',40000)
 const undated=opportunity(current,'renewed',40000)
 const report=jan([entry('Birch',[usd,early],[lost]),entry('Wall',[current],[undated])])
 const [unknown,zero]=report.rows
 assert.deepEqual([unknown.timing,unknown.bucket,unknown.approvedArrMinor,unknown.gaps],['current_only','unresolved',null,['unverified_decision']])
 assert.deepEqual([zero.opening.currency,zero.gaps,zero.resultArrMinor],['EUR',['opening_currency_changed'],0])
 assert.deepEqual(report.native.map(bridge),[['USD',2,56000,1,16000,0,0,0,16000,0,40000]])
 assert.deepEqual([report.native[0].knownOpening,report.native[0].openingArrMinor],[1,40000])
 const future=read([entry('Birch',[early])],'2026-01-01','2026-02-01','2025-12-28')
 assert.equal(future.native[0].openingArrMinor,null)
 assert.deepEqual(future.rows[0].gaps,['no_opportunity','opening_not_yet_observed'])
 assert.deepEqual(future.native.map(bridge),[['EUR',1,15000,0,null,null,null,null,null,null,15000]])
})
