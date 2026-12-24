import {insist,stmt} from './core'

const access={
 plan:['buoy_portal_grants','account_id'],
 agent:['buoy_agent_tokens'],
 integration:['buoy_integration_tokens'],
 usage:['buoy_usage_credentials'],
 inapp:['buoy_inapp_credentials'],
 webhook:['buoy_health_webhook_subscriptions'],
 playbook:['buoy_playbook_credentials','playbook_id'],
} as const satisfies Record<string,readonly [table:string,holder?:string]>

/** An answer that says "withdrawn" is about access that is here. Withdrawing the same access twice is fine. */
export async function withdrawable(db:D1Database,kind:keyof typeof access,id:string,holder?:string){
 const [table,column]=access[kind] as readonly [string,string?]
 const found=await stmt(db,`SELECT 1 FROM ${table} WHERE id=?${column?` AND ${column}=?`:''}`,id,...(column?[holder]:[])).first()
 insist(found,'Nothing was withdrawn: there is no such access here. Reload the list and choose again.',404)
}
