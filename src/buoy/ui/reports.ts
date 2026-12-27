import type {savedReports,runReport} from '../reports'
import {portfolioHealthBands,portfolioHealthPath,type PortfolioHealth} from '../reports/portfolio-health'
import type {retainedSupportEvidence,sharedRiskReport} from '../reports/shared-risk'
import {majorAmount} from '../currencies'
import {ApiError,apiCall} from './actions'
import {button,date,disclosure,escape,field,form,hidden,section,textarea} from './html'
import {shell} from './shell'
import type {Api,Fields,State} from './types'

type ReportsPage=Awaited<ReturnType<typeof savedReports>>
type ReportResult=Awaited<ReturnType<typeof runReport>>
type SharedRisk=Awaited<ReturnType<typeof sharedRiskReport>>
type SupportEvidence=Awaited<ReturnType<typeof retainedSupportEvidence>>
const path='/app/reports'
const sharedRiskPath=path+'?view=shared-risk'
const apiPath='/api/buoy/reports'
const portfolioPath=path+'?view=portfolio-health'
const select=(name:string,label:string,choices:{id:string;name:string}[],value:string)=>'<label>'+escape(label)+'<select name="'+name+'" aria-label="'+escape(label)+'">'+choices.map(c=>'<option value="'+escape(c.id)+'"'+(c.id===value?' selected':'')+'>'+escape(c.name)+'</option>').join('')+'</select></label>'
const list=(text:string|undefined)=>text??''
const fieldLabel=(key:string)=>({'ownerId':'CSM','health.status':'Health band','revenue.arrMinor':'Contracted ARR (native minor units)','revenue.mrrMinor':'Contracted MRR (native minor units)','revenue.currency':'Contract currency','name':'Account name','renewalDate':'Renewal date'} as Record<string,string>)[key]??key
const opLabel=(op:string)=>({eq:'is',ne:'is not',gt:'is greater than',gte:'is at least',lt:'is less than',lte:'is at most',contains:'contains','is-missing':'is missing'} as Record<string,string>)[op]??op

export async function readReportsPage(api:Api,request:Request,fields?:Fields){
 const query=new URL(request.url).searchParams
 if(query.get('view')==='shared-risk')return sharedRiskPage(await apiCall<SharedRisk>(api,request,apiPath+'/shared-risk'))
 if(query.has('supportEvidence')){
  const account=query.get('account')??'',observation=query.get('supportEvidence')??''
  if(!/^[A-Za-z0-9_-]+$/.test(account)||!/^[1-9][0-9]{0,18}$/.test(observation))throw new ApiError('Support evidence is unavailable in your current scope.',404)
  return supportEvidencePage(await apiCall<SupportEvidence>(api,request,apiPath+'/support-evidence/'+account+'/'+observation))
 }
 const data=await apiCall<ReportsPage>(api,request,apiPath)
 const dashboard=data.dashboards.find(d=>d.id===query.get('dashboard')),report=query.get('report')
 const results:ReportResult[]=[]
 for(const id of dashboard?.reportIds??(report?[report]:[]))results.push(await apiCall<ReportResult>(api,request,apiPath+'/'+encodeURIComponent(id)))
 return reportsPage(data,results,fields)
}

function sharedRiskPage(report:SharedRisk){
 const introduction='<p><a href="'+path+'">All reports</a></p><p>Defect IDs recorded as active on two or more accounts you can read. Exposed ARR is the current recurring revenue you can see, shown separately in each currency. Stale support observations are included and marked.</p>'
 const clusters=report.clusters.map(cluster=>{
  const defect=escape(cluster.defectId)
  const totals=cluster.totals.length?`<div data-scroll-x><table aria-label="${defect} exposed ARR"><thead><tr><th scope="col">Currency</th><th scope="col">Accounts with ARR</th><th scope="col">Exposed ARR</th></tr></thead><tbody>${cluster.totals.map(total=>`<tr><th scope="row">${escape(total.currency)}</th><td>${total.accountCount}</td><td>${escape(majorAmount(BigInt(total.arrMinor),total.currency))}</td></tr>`).join('')}</tbody></table></div>`:''
  const missing=cluster.unavailableArrCount?`<p>ARR unavailable for ${cluster.unavailableArrCount} ${cluster.unavailableArrCount===1?'account':'accounts'}.</p>`:''
  const staleCount=cluster.citations.filter(source=>source.stale).length
  const stale=staleCount?`<p>Stale support evidence for ${staleCount} ${staleCount===1?'account':'accounts'}.</p>`:''
  const citations=cluster.citations.map(source=>`<li>${escape(source.accountName)} · <a href="${escape(source.href)}">${escape(source.reference)}</a> · ${date(source.observedAt)}${source.stale?' · Stale evidence':''}</li>`).join('')
  return `<article class="record"><h3>${defect}</h3><p>${cluster.accountCount} affected accounts</p>${stale}${totals}${missing}<details><summary>Support evidence for ${defect}</summary><ul>${citations}</ul></details></article>`
 }).join('')
 return section('Shared causes of portfolio risk',introduction+(clusters||'<p>No active defect ID is shared by two or more accounts in your scope.</p>'),'shared-risk')
}

function supportEvidencePage(source:SupportEvidence){
 const stale=source.stale?` · Stale evidence (older than ${source.staleAfterDays} days)`:''
 return section('Retained support evidence',`<p><a href="${sharedRiskPath}">Shared causes of portfolio risk</a></p><h3>${escape(source.accountName)}</h3><dl><dt>Observed</dt><dd>${date(source.observedAt)}${stale}</dd><dt>Source</dt><dd>Manual support snapshot</dd><dt>Reference</dt><dd>${escape(source.reference)}</dd><dt>Active defect IDs</dt><dd>${escape(source.defectIds?.join(', '))}</dd><dt>Open tickets</dt><dd>${escape(source.openTickets)}</dd><dt>Urgent tickets</dt><dd>${escape(source.urgentTickets)}</dd></dl>`,'support-evidence')
}

function reportsPage(data:ReportsPage,results:ReportResult[],fields?:Fields){
 let body=section('Reports and dashboards','<p>'+escape(data.interpretation)+'</p><p>Report publishing and delivery are separate. No scheduled delivery is configured by creating a report.</p>','report-introduction')
 if(data.canReadSharedRisk)body+=section('Portfolio risk',`<p><a href="${sharedRiskPath}">Shared causes of portfolio risk</a></p>`,'portfolio-risk')
 if(data.canViewPortfolioHealth)body+=section('Prebuilt dashboards',`<p><a href="${portfolioPath}">Portfolio health over time</a> shows weekly counts from retained scorecards. It opens on the last 28 UTC dates, including today.</p>`)
 body+=section('Saved dashboards',data.dashboards.length?'<ul>'+data.dashboards.map(d=>'<li><a href="'+path+'?dashboard='+encodeURIComponent(d.id)+'">'+escape(d.name)+'</a> · '+d.reportIds.length+' visible reports</li>').join('')+'</ul>':'<p>No dashboards are shared with your current role.</p>','saved-dashboards')
 body+=section('Saved reports',data.reports.length?'<ul>'+data.reports.map(r=>'<li><a href="'+path+'?report='+encodeURIComponent(r.id)+'">'+escape(r.spec.name)+'</a></li>').join('')+'</ul>':'<p>No reports are shared with your current role.</p>','saved-reports')
 for(const r of results){const groups=r.result.groups,max=Math.max(1,...groups.flatMap(g=>g.value===null?[]:[Math.abs(g.value)]));body+=section(r.spec.name,'<p>'+r.result.count+' matching accounts · '+escape(r.result.unit)+' · '+escape(r.spec.operation)+' of '+escape(r.spec.formula??fieldLabel(r.spec.measure))+'.</p><p>Filters: '+escape(r.spec.rules.conditions.length?r.spec.rules.conditions.map(c=>fieldLabel(c.field)+' '+opLabel(c.op)+(c.value===undefined?'':' '+String(c.value))).join(r.spec.rules.match==='all'?' and ':' or '):'All permitted accounts')+' · Segment: '+escape(data.segments.find(s=>s.id===r.spec.segmentId)?.name??'All permitted accounts')+'</p><div data-scroll-x><table aria-label="'+escape(r.spec.name)+' values"><thead><tr><th scope="col">Group</th><th scope="col">Currency</th><th scope="col">Accounts</th><th scope="col">Missing</th><th scope="col">Value</th></tr></thead><tbody>'+groups.map(g=>'<tr><th scope="row">'+escape(g.label)+'</th><td>'+escape(g.currency??'—')+'</td><td>'+g.count+'</td><td>'+g.missing+'</td><td>'+escape(g.value??'Unavailable')+(g.reason?' · '+escape(g.reason):'')+'</td></tr>').join('')+'</tbody></table></div>'+(r.spec.chart==='bar'?'<ul aria-label="'+escape(r.spec.name)+' chart">'+groups.map(g=>'<li>'+escape(g.label)+' '+escape(g.currency??'')+': '+escape(g.value??'Unavailable')+(g.value===null?'':' <meter min="'+(-max)+'" max="'+max+'" value="'+g.value+'" aria-label="'+escape(g.label+' '+(g.currency??'')+' value')+'">'+g.value+'</meter>')+'</li>').join('')+'</ul>':'')+'<p><a href="/api/buoy/reports/'+encodeURIComponent(r.id)+'/export.csv">Export '+escape(r.spec.name)+' to CSV</a> · <a href="/api/buoy/reports/'+encodeURIComponent(r.id)+'/delivery-preview.txt">Preview delivery text</a></p>'+disclosure('Calculation inputs','Read the formula result and explanation for every matching account.','<ul>'+r.result.inputs.map(i=>'<li>'+escape(i.id)+' · '+escape(i.value??'Unavailable')+' · '+escape(i.explanation)+' · '+escape(JSON.stringify(i.inputs))+'</li>').join('')+'</ul>','report-inputs-'+r.id), 'report-result-'+r.id)
  if(r.canEdit)body+=disclosure('Edit '+r.spec.name,'Changes require this report’s current revision.',form('report-edit-'+r.id,path,hidden('action','report-edit')+hidden('id',r.id)+hidden('revision',r.revision)+textarea('spec','Report definition JSON',fields?.id===r.id?fields.spec:JSON.stringify(r.spec,null,2))+button('Save report changes')),'report-edit-panel-'+r.id,fields?.id===r.id)
 }
 if(data.canManage){
 body+=disclosure('Start from a dashboard','Choose a private starter using current accounts or a current segment.',form('dashboard-preset',path,hidden('action','dashboard-preset')+select('presetId','Starter dashboard',[{id:'',name:'Choose a starter'},...data.presets],fields?.action==='dashboard-preset'?fields.presetId:'')+select('segmentId','Starter segment',[{id:'',name:'All permitted accounts'},...data.segments],fields?.action==='dashboard-preset'?fields.segmentId:'')+'<ul>'+data.presets.map(p=>'<li><strong>'+escape(p.name)+'</strong>: '+escape(p.description)+'</li>').join('')+'</ul><p>Creates one private dashboard and a saved report with a bar chart, text table and CSV export. Current segment membership is applied before counting. No role shares or scheduled deliveries are created.</p>'+button('Create private starter')),'dashboard-preset-panel',fields?.action==='dashboard-preset')
 const all=Object.keys(data.catalog),numbers=all.filter(k=>data.catalog[k]==='number'),group=fields?.groupBy??'ownerId'
 body+=disclosure('Build a report','Filter current accounts, group by a field and show the calculation.',form('report-create',path,hidden('action','report-create')+field('name','Report name',fields?.name??'At-risk ARR by CSM')+select('groupBy','Group by',all.map(k=>({id:k,name:fieldLabel(k)})),group)+select('measure','Measure',[{id:'count',name:'Account count'},...numbers.map(k=>({id:k,name:fieldLabel(k)}))],fields?.measure??(numbers.includes('revenue.arrMinor')?'revenue.arrMinor':'count'))+select('operation','Aggregation',['sum','average','count'].map(k=>({id:k,name:k})),fields?.operation??(numbers.length?'sum':'count'))+select('segmentId','Segment',[{id:'',name:'All permitted accounts'},...data.segments],fields?.segmentId??'')+textarea('rules','Filter rules JSON',fields?.rules??JSON.stringify({match:'all',conditions:[{field:'health.status',op:'eq',value:'at-risk'}]},null,2))+field('formula','Calculated column formula (optional)',fields?.formula??'','text',false)+select('chart','Display',[{id:'bar',name:'Bar chart and table'},{id:'table',name:'Table'}],fields?.chart??'bar')+field('sharedRoles','Viewer role IDs, comma separated (optional)',list(fields?.sharedRoles),'text',false)+'<p>Available role IDs: '+escape(data.roles.join(', '))+'. Sharing grants this definition only; current record and field permissions still apply.</p>'+button('Save report')),'report-create-panel',fields?.action==='report-create')
 body+=disclosure('Create a dashboard','Choose saved reports and explicitly share the dashboard.',form('dashboard-create',path,hidden('action','dashboard-create')+field('name','Dashboard name',fields?.action==='dashboard-create'?fields.name:'')+textarea('reportIds','Report IDs, comma separated',fields?.reportIds??data.reports.map(r=>r.id).join(','))+field('sharedRoles','Dashboard viewer role IDs, comma separated (optional)',fields?.action==='dashboard-create'?fields.sharedRoles:'','text',false)+button('Save dashboard')),'dashboard-create-panel',fields?.action==='dashboard-create')
 }
 return body
}

export async function portfolioHealthPage(request: Request, api: Api, state: State) {
 const title = 'Portfolio health over time'
 const query = new URL(request.url).searchParams
 query.delete('view')
 let body: string, status = 200
 try {
  const report = await apiCall<PortfolioHealth>(api, request, portfolioHealthPath + '?' + query)
  body = portfolioHealthPanel(report)
 } catch (error) {
  status = error instanceof ApiError ? error.status : 503
  const message = error instanceof ApiError ? error.message : 'Reload the dashboard to try again.'
  body = section('Portfolio health unavailable', `<p role="alert">${escape(message)}</p><p><a href="${portfolioPath}">Reset filters</a> · <a href="${path}">Back to reports</a></p>`)
 }
 return shell({title, body, state, current: path, status})
}

function portfolioHealthPanel(report: PortfolioHealth) {
 const {start, end, segmentId, segments, accountCount, weeks} = report
 const query = new URLSearchParams({start, end})
 if (segmentId) query.set('segmentId', segmentId)
 const choices = [{id: '', name: 'All permitted accounts'}, ...segments]
 const applied = choices.find(choice => choice.id === (segmentId ?? ''))!
 const total = `${accountCount} ${accountCount === 1 ? 'account' : 'accounts'}`
 const period = (from: string, through: string) =>
  `<time datetime="${from}">${from}</time> to <time datetime="${through}">${through} UTC</time>`
 const filters = `<form method="get" action="${path}" class="portfolio-health-filters">
  ${hidden('view', 'portfolio-health')}
  ${field('start', 'Start date (UTC)', start, 'date')}
  ${field('end', 'End date (UTC)', end, 'date')}
  ${select('segmentId', 'Segment', choices, applied.id)}
  ${button('Apply filters')}
 </form>`
 const chart = `<div data-scroll-x class="portfolio-health-scroll" role="region" tabindex="0" aria-label="Weekly health chart" aria-describedby="portfolio-health-applied">
  <ol class="portfolio-health-weeks">${weeks.map(week => `<li>
   <h4>${period(week.start, week.end)}</h4>
   ${portfolioHealthBands.map(({key, label}) => {
    const count = week.counts[key]
    const value = `${count} of ${total}`
    return `<div>
     <span>${label} <b>${count}</b></span>
     ${accountCount ? `<meter data-band="${key}" min="0" max="${accountCount}" value="${count}"
      aria-label="${label}, ${week.start} to ${week.end}" aria-valuetext="${value}" title="${value}">${count}</meter>` : ''}
    </div>`
   }).join('')}
  </li>`).join('')}</ol>
 </div>`
 const table = `<div data-scroll-x class="portfolio-health-scroll portfolio-health-table" role="region" tabindex="0" aria-label="Weekly health table" aria-describedby="portfolio-health-applied">
  <table aria-label="Weekly health-band counts"><thead><tr><th scope="col">Week start (UTC)</th><th scope="col">Week end (UTC)</th>
  ${portfolioHealthBands.map(band => `<th scope="col">${band.label}</th>`).join('')}</tr></thead><tbody>
  ${weeks.map(week => `<tr><th scope="row">${week.start}</th><th scope="row">${week.end}</th>
   ${portfolioHealthBands.map(band => `<td>${week.counts[band.key]}</td>`).join('')}</tr>`).join('')}
  </tbody></table>
 </div>`
 return section('Weekly health bands', `<p><a href="${path}">Back to reports</a></p>
  <p>Choose up to 366 days through today, including both dates. Apply filters to update the chart, table and CSV.</p>${filters}
  <p id="portfolio-health-applied"><strong>Applied filters</strong> · ${escape(applied.name)} · ${period(start, end)} · ${accountCount ? total : 'No matching accounts'}</p>
  <p><a href="${portfolioHealthPath}/export.csv?${escape(query)}" aria-describedby="portfolio-health-applied">Export portfolio health to CSV</a> · The file contains dates and counts only. Keep the applied segment name with your copy.</p>
  <p>Weeks run Monday to Sunday in UTC, clipped to the applied dates. Each account counts once per week in its last retained band on or before the end date shown. A band can carry forward from before the range.</p>
  <p><strong>Unknown</strong> is a recorded band. <strong>Missing history</strong> means no retained band by that date. A zero means no accounts in that column that week. Weeks outside the range have no row.</p>
  <h3>Weekly health chart</h3>
  ${accountCount ? `<p>A full bar represents ${total}.</p>` : ''}${chart}
  <h3>Weekly health table</h3>
  <p class="portfolio-health-hint">Scroll sideways to read all five counts for each week.</p>${table}
  <p>Counts use current account access and current segment membership. These observations do not predict churn.</p>`, 'portfolio-health')
}
