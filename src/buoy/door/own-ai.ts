import type {Bindings} from '../../auth.server'
import {holdState} from '../ai/hold'
import {escape} from '../ui/html'

const PLAIN='Pause holds linked agents and Buoy’s own AI, playbook webhooks and onboarding follow-up. Reminders and other plain rules go on.'
/** Says on the owner's Agents page what Pause means for Buoy's own AI. Base has no place for a tool's words there (BASE-PATCH). */
export async function withOwnAi(env:Bindings,request:Request,response:Response){
 if(request.method!=='GET'||response.status!==200||new URL(request.url).pathname!=='/agents'||!response.headers.get('content-type')?.startsWith('text/html'))return response
 const hold=await holdState(env),words=escape(hold?hold.why+' '+hold.also:PLAIN)
 const link=hold?.by==='stopped'?' <a href="/app/settings/ai">Open AI settings</a>':hold?.by==='switch'?' <a href="/app/audit#agent-authority">Open Audit</a>':''
 const page=(await response.text()).replace(/<p data-agents-state>[^<]*<\/p>/,state=>`${state}<p data-agents-own-ai>${words}${link}</p>`)
 const headers=new Headers(response.headers);headers.delete('content-length')
 return new Response(page,{status:200,headers})
}
