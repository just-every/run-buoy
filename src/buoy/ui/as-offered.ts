import type {renewalsState} from '../renewals'
import {outcomeName} from '../renewals/outcome-names'
import {quantities} from '../revenue/model'
import type {OfferedQuantity} from '../revenue/types'
import {button,date,escape,field,form,hidden,money,section,textarea,valueOf} from './html'
import type {Fields,State} from './types'

export type AsOfferedPage=Pick<Awaited<ReturnType<typeof renewalsState>>,'asOffered'|'recordedAsOffered'>
const path='/app/renewals'

/** The owner's own choice about renewals signed exactly as offered, and every one recorded that way. */
export function asOfferedSection({asOffered,recordedAsOffered}:AsOfferedPage,state:State){
 const owner=state.operator.role==='owner'
 if(!owner&&!asOffered&&!recordedAsOffered.length)return ''
 const now=asOffered?`<p>Allowed by ${escape(asOffered.name)} on ${date(asOffered.since)}. An agent may record these answers without asking a person.</p>`
  :'<p>Not allowed. Your company policy decides who is asked about each answer.</p>'
 const change=owner?form('renewal-as-offered',path,hidden('action','renewal-as-offered')+hidden('enabled',asOffered?'no':'yes')+button(asOffered?'Ask me again':'Record these without asking me')).replace(' data-draft',''):''
 const rows=recordedAsOffered.map(row=>`<li class="record"><a href="${path}?renewal=${encodeURIComponent(row.id)}#renewal-record">${escape(row.name)}</a><p>${row.decisionConflict?'Conflicting decisions · original record · ':row.sourceGap?'Yearly change unresolved · original record · ':''}${escape(outcomeName(row.outcome))} · ${money(row.resultArrMinor!,row.currency)} a year · Recorded ${date(row.approvedAt!)}</p></li>`).join('')
 return section('Renewals signed exactly as offered',`<p>The customer signed the saved offer: the same price, length, quantity and first day, nothing already agreed is replaced and the notice period stays. If you allow it, such an answer counts as standard work in your company policy instead of a commitment, whatever its amount. A policy that forbids commitments, or keeps a daily limit on them or on money, still decides. An answer prepared before it was allowed still waits.</p>${now}${change}<h3>Recorded without asking</h3>${rows?`<ul class="journal">${rows}</ul>`:'<p>None yet.</p>'}`,'renewals-as-offered')
}

/** What the offer covers and when it starts. Left empty, both follow from the renewed term. */
export function offeredScope(draft:Fields|undefined,prior?:{quantities?:OfferedQuantity[];firstDay?:string}){
 return field('firstDay','First day of the offered term',valueOf(draft,'firstDay',prior?.firstDay??''),'date',false)+
  textarea('quantities','Offered quantity per product (one per line, such as 10 x Workspace)',valueOf(draft,'quantities',prior?.quantities?.map(line=>`${line.quantity} x ${line.product}`).join('\n')??''),false)+
  '<p>Leave both empty to offer the same products and quantities from the day after the last covered day.</p>'
}
export const scopeText=({quantities:lines,firstDay}:{quantities?:OfferedQuantity[];firstDay?:string})=>
 lines&&firstDay?`For ${lines.map(line=>`${line.quantity} × ${escape(line.product)}`).join(', ')}, from ${date(firstDay)}`:'No quantity or first day was saved with it. Save it again to compare them with the signed paper.'
/** The offered lines as typed, or null when one cannot be read. */
export function typedQuantities(text:string):OfferedQuantity[]|null{
 const lines=text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean).map(line=>/^(\d+)\s*[x×]\s*(\S.*)$/i.exec(line))
 return lines.every(line=>line!==null)?quantities(lines.map(line=>({quantity:Number(line[1]),product:line[2]}))):null
}
