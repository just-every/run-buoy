import {stmt} from '../core'
import {FROM,LIVE} from './authority'

export function recordPortalReminder(db:D1Database,planId:string,taskId:string,on:string,stamp:string,expiresAfter:number){
 return stmt(db,`INSERT INTO buoy_onboarding_portal_reminders(task_id,plan_id,person_id,operator_id,recorded_at)
  SELECT ?,g.plan_id,g.person_id,g.operator_id,? FROM ${FROM}
  WHERE ${LIVE} AND g.plan_id=?
  AND EXISTS(SELECT 1 FROM json_each(g.task_ids) WHERE value=?)
  AND EXISTS(SELECT 1 FROM buoy_tasks t JOIN json_each(p.document,'$.onboarding.tasks') j ON t.id=json_extract(j.value,'$.taskId')
   WHERE t.id=? AND t.account_id=g.account_id AND t.type='onboarding' AND t.completed_at IS NULL AND t.due_date<?
   AND json_extract(j.value,'$.customer')=1)
  AND (SELECT disabled FROM buoy_agent_settings WHERE singleton=1)=0
  AND NOT EXISTS(SELECT 1 FROM agent_door_state WHERE id=1 AND local_paused=1)
  ON CONFLICT DO NOTHING`,taskId,stamp,expiresAfter,planId,taskId,taskId,on)
}

export async function portalReminders(db:D1Database,grantId:string,operatorId:string,on:string){
 return (await stmt(db,`SELECT t.id AS taskId,t.due_date AS dueDate,n.recorded_at AS recordedAt
  FROM ${FROM} JOIN buoy_onboarding_portal_reminders n ON n.plan_id=g.plan_id AND n.person_id=g.person_id AND n.operator_id=g.operator_id
  JOIN buoy_tasks t ON t.id=n.task_id AND t.account_id=g.account_id
  WHERE g.id=? AND g.operator_id=? AND ${LIVE} AND t.type='onboarding' AND t.completed_at IS NULL AND t.due_date<?
  AND EXISTS(SELECT 1 FROM json_each(g.task_ids) WHERE value=t.id)
  AND EXISTS(SELECT 1 FROM json_each(p.document,'$.onboarding.tasks') WHERE json_extract(value,'$.taskId')=t.id AND json_extract(value,'$.customer')=1)
  ORDER BY t.due_date,t.id`,grantId,operatorId,Date.now(),on).all<{taskId:string;dueDate:string;recordedAt:string}>()).results
}
