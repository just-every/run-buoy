import type {HoldState} from '../ai/hold'
import {button,escape,form,hidden} from './html'

/** Why Buoy's own AI stands still and what starts it again. After a Stop only the owner can, so the button is theirs. */
export function aiHoldNotice(hold:HoldState|null|undefined,owner=false,action='/app/settings/ai'){
 if(!hold)return ''
 const start=!owner?'':hold.by==='switch'&&action!=='/app/audit'?'<p><a href="/app/audit#agent-authority">Open Pause all agents</a></p>'
  :hold.by==='here'?'<p><a href="/agents">Open Agents</a></p>'
  :hold.by!=='stopped'?'':action==='/app/settings/ai'
  ?form('ai-go-on',action,hidden('action','go-on')+button('Let Buoy’s own work go on'))
  :'<p><a href="/app/settings/ai">Open AI settings</a></p>'
 return `<section class="panel" id="ai-hold"><h2>Buoy’s AI stands still</h2><p>${escape(hold.why)}</p><p>${escape(hold.also)}</p>${start}</section>`
}
