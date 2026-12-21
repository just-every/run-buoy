import {activeCapacity} from '../play/publication'
import {auditRecord} from '../audit-records'
import {guard,id,stmt,type Actor} from '../core'
import {taskAttribution} from '../task-completion'
import type {Experiment,Subject} from './records'

export const privateStep={
 id:'check-in',kind:'task',dueDays:7,next:1,
 title:'Prepare a private agenda for an optional additional check-in. No customer contact. Keep all contracted services unchanged.',
}

export function checkInBook(name:string,actor:Actor,at:Date){
 const step=actor.door?privateStep:{...privateStep,title:'Offer an optional additional customer success check-in. Keep all contracted services unchanged.'}
 const config={name,ownerId:actor.id,enabled:true,reentryDays:365,failureThreshold:1,trigger:{kind:'manual'},entry:null,exit:null,steps:[step]}
 return {id:id(),revision:id(),document:JSON.stringify(config),enabled:1,published_at:at.toISOString()}
}

type Plan={subject:Subject;plan:{id:string;guards:D1PreparedStatement[];statements:D1PreparedStatement[]}}

// Both paths freeze the same observations and run links. The person route
// advances to pending proposals. Signed plans include their private task.
export function enrollmentWrites(db:D1Database,actor:Actor,row:Experiment,cohort:Subject[],book:ReturnType<typeof checkInBook>,plans:Plan[],reference:string){
 const {id:key,revision}=row,d=JSON.parse(row.document)
 const {id:bookId,revision:version,published_at:at}=book
 const healthId=id(),renewalId=id(),deadline=new Date(Date.parse(at)+d.windowDays*86400000).toISOString()
 const by=actor.door?taskAttribution(actor):'person:'+actor.id
 const writes=[
  activeCapacity(db,bookId),
  guard(db,"EXISTS(SELECT 1 FROM buoy_experiments WHERE id=? AND revision=? AND status='proposed' AND document=?)",key,revision,row.document),
  stmt(db,'INSERT INTO buoy_playbooks(id,revision,document,enabled,published_at) VALUES(?,?,?,?,?)',bookId,version,book.document,1,at),
  stmt(db,'INSERT INTO buoy_playbook_versions(id,playbook_id,document,published_by,published_at) VALUES(?,?,?,?,?)',version,bookId,book.document,by,at),
 ]
 for(const kind of ['healthy','renewed'] as const){
  const reportId=kind==='healthy'?healthId:renewalId
  const document={name:d.name+' '+kind,segmentId:d.segmentId,segmentName:d.segmentName,kind,windowDays:d.windowDays}
  writes.push(stmt(db,'INSERT INTO buoy_outcomes(id,document,started_at,deadline,created_by,operation_key) VALUES(?,?,?,?,?,?)',
   reportId,JSON.stringify(document),at,deadline,actor.door?by:actor.id,'experiment:'+key+':'+kind))
  for(const s of cohort)writes.push(stmt(db,'INSERT INTO buoy_outcome_accounts(report_id,account_id,cohort,baseline_revision) VALUES(?,?,?,?)',
   reportId,s.account_id,s.cohort,JSON.parse(s.baseline).revision))
 }
 for(const {subject,plan} of plans)writes.push(...plan.guards,...plan.statements,
  stmt(db,'UPDATE buoy_experiment_accounts SET run_id=? WHERE experiment_id=? AND account_id=?',plan.id,key,subject.account_id),
  stmt(db,'UPDATE buoy_outcome_accounts SET run_id=? WHERE report_id IN(?,?) AND account_id=?',plan.id,healthId,renewalId,subject.account_id))
 writes.push(stmt(db,`UPDATE buoy_experiments SET status='approved',approved_by=?,approved_at=?,approval_reference=?,
  health_report_id=?,renewal_report_id=?,playbook_id=? WHERE id=?`,by,at,reference,healthId,renewalId,bookId,key),
  auditRecord(db,actor,actor.door?'experiment.enrolled':'experiment.approved','experiment:'+key),stmt(db,'DELETE FROM buoy_assertions'))
 return writes
}
