import type {Bindings} from '../../auth.server'
import type {ToolContext,ToolDefinition} from '../../modules/agent-door/index.ts'
import {enrollCheckIns,completeCheckIn} from '../experiments/delegated'
import {checkExperiment} from '../experiments/evidence'
import {privateStep} from '../experiments/enrollment'
import type {ExperimentScope} from './authority'
import {nativeActor,nativeCall} from './native'
import {identifier,objectSchema,string} from './schema'

const experiment={id:identifier,revision:string}
const completion={...experiment,accountId:identifier,accountRevision:string,taskId:identifier,
 outcome:{...string,maxLength:500,pattern:'\\S'},evidence:{...string,pattern:'\\S'}}
const task={id:identifier,accountId:identifier,accountRevision:string,runId:identifier,ownerId:identifier,title:string,dueDate:string}
const tasks={type:'array',items:objectSchema(task,Object.keys(task))}

export function checkInTool(env:Bindings,scope:ExperimentScope):ToolDefinition{
 const db=env.DB,complete=scope==='experiment.complete'
 const fields=complete?completion:experiment
 const admit=async(args:Record<string,unknown>,ctx:ToolContext,replay=false)=>{
  const {actor}=await nativeActor(env,ctx,scope,true)
  return checkExperiment(db,actor,scope,args,replay)
 }
 return {
  name:'buoy.'+scope,scope,readOnly:false,classes:['standard'],clauses:['AGENT-002','PLAY-002','SURFACE-002'],untrusted:true,
  title:complete?'Record private check-in work':'Enroll a matched private check-in experiment',
  description:complete?'Record your internal agenda and evidence on one assigned experiment task. Use the exact experiment revision and task receipt. No contact or measured outcome.':
   'Create one private agenda task per enrolled account from your signed preparation. Supply only its id and revision. All pairs must still be assigned to the sponsor. No customer contact.',
  inputSchema:objectSchema(fields,Object.keys(fields)),
  outputSchema:complete?objectSchema({id:identifier,accountId:identifier,status:{const:'completed'},completedAt:string},['id','accountId','status','completedAt']):
   objectSchema({...experiment,tasks},['id','revision','tasks']),
  target:(args,ctx)=>nativeCall(async()=>(await admit(args,ctx)).target),
  classify:(args,ctx,completed)=>nativeCall(async()=>[{class:'standard',facts:{measure:(await admit(args,ctx,!!completed)).measure}}]),
  summary:(args,ctx)=>nativeCall(async()=>{
   const {target,d,enrolled}=await admit(args,ctx)
   const items=complete?['Account '+args.accountId,'Revision '+args.accountRevision,'Outcome '+args.outcome,'Evidence '+args.evidence]:
    [privateStep.title,enrolled.length+' private tasks, due in seven days',enrolled.length+' comparison accounts receive no work',
     'Segment '+d.segmentName,'Measure '+d.successMetric+' over '+d.windowDays+' UTC days']
   return {target:{id:target.id,name:d.name},items:['Experiment '+args.id,'Revision '+args.revision,...items]}
  }),
  run:(args,ctx)=>nativeCall(async()=>{
   const checked=await admit(args,ctx)
   return {result:complete?await completeCheckIn(db,checked,args):await enrollCheckIns(db,checked,ctx.approvalBatch)}
  }),
 }
}
