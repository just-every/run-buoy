import {date,insist,object,text} from '../core'
import {localTime} from '../settings'

export interface Onboarding {
 goLiveOn: string
 tasks: {taskId:string; customer:boolean; dependsOn:string|null}[]
}
export interface TrackedTask {id:string; title:string; dueDate:string; completedAt:string|null}
export interface DateChange {taskId:string; dependencyId:string; from:string; to:string}

export function onboardingConfig(value:unknown, linked:TrackedTask[]) {
 if(value===null||value===undefined)return undefined
 const input=object(value),goLiveOn=date(input.goLiveOn,'Target go-live date')
 insist(Array.isArray(input.tasks)&&input.tasks.length>0&&input.tasks.length<=50,'Choose 1 to 50 linked onboarding tasks.')
 const tasks:Onboarding['tasks']=input.tasks.map(raw=>{
  const row=object(raw),taskId=text(row.taskId,'Onboarding task',100)
  insist(linked.some(t=>t.id===taskId),'Choose an onboarding task linked to this plan.')
  insist(typeof row.customer==='boolean','Choose a staff or customer owner for each onboarding task.')
  const dependsOn=row.dependsOn==null?null:text(row.dependsOn,'Preceding task',100)
  return {taskId,customer:row.customer,dependsOn}
 })
 const dependencies=new Map(tasks.map(t=>[t.taskId,t.dependsOn]))
 insist(dependencies.size===tasks.length,'Track each onboarding task once.')
 for(const task of tasks){
  const visited=new Set([task.taskId])
  for(let prior=task.dependsOn;prior;prior=dependencies.get(prior)??null){
   insist(dependencies.has(prior),'Preceding tasks must belong to the same onboarding plan.')
   insist(!visited.has(prior),'Onboarding task dependencies cannot form a cycle.')
   visited.add(prior)
  }
 }
 return {goLiveOn,tasks} satisfies Onboarding
}

function nextDay(day:string){
 const next=new Date(Date.parse(day)+86400000).toISOString()
 return next.startsWith('+')?null:next.slice(0,10)
}

export function forecastOnboarding(config:Onboarding,tasks:TrackedTask[],today:string,timeZone:string|null){
 const work=new Map(tasks.map(t=>[t.id,t])),settings=new Map(config.tasks.map(t=>[t.taskId,t]))
 const projections=new Map<string,{earliest:string; causedBy:string[]}|null>()
 const changes:DateChange[]=[]
 function estimate(taskId:string):{earliest:string; causedBy:string[]}|null{
  if(projections.has(taskId))return projections.get(taskId)!
  const task=work.get(taskId),setting=settings.get(taskId)
  // Missing predecessors and malformed stored cycles cannot produce dates.
  projections.set(taskId,null)
  if(!task||!setting)return null
  if(task.completedAt){
   const result={earliest:localTime(timeZone,new Date(task.completedAt)).date,causedBy:[]}
   projections.set(taskId,result)
   return result
  }
  const prior=setting.dependsOn?estimate(setting.dependsOn):null
  if(setting.dependsOn&&!prior)return null
  const after=prior?nextDay(prior.earliest):null
  const earliest=[task.dueDate,today,after??''].sort().at(-1)!
  const causedBy=setting.dependsOn&&after&&after>task.dueDate?[setting.dependsOn,...prior!.causedBy]:[]
  if(setting.dependsOn&&after&&after>task.dueDate&&prior!.earliest>work.get(setting.dependsOn)!.dueDate){
   changes.push({taskId,dependencyId:setting.dependsOn,from:task.dueDate,to:earliest})
  }
  const result={earliest,causedBy}
  projections.set(taskId,result)
  return result
 }
 const blockers=new Set<string>()
 for(const task of tasks){
  const projected=estimate(task.id)
  if(!task.completedAt&&projected&&projected.earliest>config.goLiveOn){
   for(const taskId of [task.id,...projected.causedBy])if(!work.get(taskId)?.completedAt)blockers.add(taskId)
  }
 }
 return {changes,blockers:tasks.filter(t=>blockers.has(t.id))}
}
