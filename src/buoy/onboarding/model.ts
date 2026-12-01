import {insist} from '../core'

interface TaskTemplate {
 id: string
 title: string
 phase: string
 side: 'internal' | 'customer'
 days: number
 dependsOn: string[]
}

interface Template {
 id: string
 name: string
 tasks: TaskTemplate[]
}

// Roots are relative to target go-live. Later tasks are relative to the
// latest prerequisite. List prerequisites before their dependent tasks.
export const templates: Template[] = [
 {id:'implementation', name:'New customer implementation', tasks:[
  {id:'prepare', title:'Prepare the workspace', phase:'Setup', side:'internal', days:-14, dependsOn:[]},
  {id:'configure', title:'Confirm workspace setup', phase:'Validation', side:'customer', days:3, dependsOn:['prepare']},
  {id:'review', title:'Run the go-live review', phase:'Launch', side:'internal', days:4, dependsOn:['configure']},
 ]},
 {id:'rollout', name:'Existing customer rollout', tasks:[
  {id:'enable', title:'Enable the new product', phase:'Preparation', side:'internal', days:-10, dependsOn:[]},
  {id:'train', title:'Prepare training materials', phase:'Preparation', side:'internal', days:-7, dependsOn:[]},
  {id:'validate', title:'Validate the new product', phase:'Validation', side:'customer', days:2, dependsOn:['enable','train']},
  {id:'review', title:'Review rollout readiness', phase:'Launch', side:'internal', days:3, dependsOn:['validate']},
 ]},
]

interface Task extends TaskTemplate {
 plannedOn: string | null
 completedAt: string | null
}
export interface Schedule {
 name: string
 templateName: string
 targetOn: string
 tasks: Task[]
}
export interface ProjectRow {
 id: string
 account_id: string
 revision: string
 staff_owner_id: string
 customer_owner_id: string | null
 document: string
}

export function startSchedule(templateId: unknown, name: string, targetOn: string): Schedule {
 const template = templates.find(choice => choice.id === templateId)
 insist(template, 'Choose an onboarding template.')
 return {name, templateName:template.name, targetOn, tasks:template.tasks.map(task => ({...task, plannedOn:null, completedAt:null}))}
}

function addDays(on: string, days: number) {
 const result = new Date(Date.parse(on) + days * 86400000).toISOString().split('T')[0]
 insist(/^\d{4}-\d{2}-\d{2}$/.test(result), 'The schedule falls outside the supported calendar.')
 return result
}

export function projectSchedule(schedule: Schedule, today: string) {
 const prerequisites = new Map<string, {dueOn: string; completedAt: string | null}>()
 const tasks = schedule.tasks.map(task => {
  const dependencies = task.dependsOn.map(key => prerequisites.get(key)!)
  const anchor = dependencies.length ? dependencies.map(dep => dep.dueOn).sort().at(-1)! : schedule.targetOn
  const earliestOn = addDays(anchor, task.days)
  const requestedOn = task.plannedOn ?? earliestOn
  const dueOn = dependencies.length && requestedOn < earliestOn ? earliestOn : requestedOn
  const blocked = dependencies.some(dep => !dep.completedAt)
  prerequisites.set(task.id, {dueOn, completedAt:task.completedAt})
  return {...task, dueOn, blocked, overdue:!task.completedAt && dueOn < today}
 })
 const open = tasks.filter(task => !task.completedAt)
 const overdueCustomerTasks = open.filter(task => task.side === 'customer' && task.overdue).map(task => task.title)
 const missedTarget = open.length > 0 && schedule.targetOn < today
 const beyondTarget = open.some(task => task.dueOn > schedule.targetOn)
 const atRisk = overdueCustomerTasks.length > 0 || missedTarget || beyondTarget
 return {
  status:open.length === 0 ? 'complete' : atRisk ? 'at-risk' : 'on-track',
  name:schedule.name, templateName:schedule.templateName, targetOn:schedule.targetOn, tasks,
  completed:tasks.length - open.length,
  percentComplete:Math.round(100 * (tasks.length - open.length) / tasks.length),
  overdueCustomerTasks,
  missedTarget, beyondTarget,
 }
}

export function findTask(schedule: Schedule, taskId: string, today: string) {
 const task = projectSchedule(schedule, today).tasks.find(task => task.id === taskId)
 insist(task, 'Onboarding task not found.', 404)
 return task
}

export function completeTask(schedule: Schedule, taskId: string, side: Task['side'], stamp: string) {
 const task = findTask(schedule, taskId, stamp.slice(0, 10))
 insist(task.side === side, 'This task is assigned to someone else.', 403)
 insist(!task.completedAt, 'This task is already complete.', 409)
 insist(!task.blocked, 'A prerequisite is still open.', 409)
 schedule.tasks.find(task => task.id === taskId)!.completedAt = stamp
}
