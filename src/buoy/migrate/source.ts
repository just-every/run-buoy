import {churnzeroJourneys,journeyColumns} from './churnzero-journeys'
import {churnzeroApiRows} from './churnzero-api'
import {parseJson} from '../../modules/import-kit/src/readers/json.ts'
import {churnzeroHealth,healthFields} from './churnzero-health'
import {churnzeroRecords,stated} from './churnzero-records'
import {planhatMigration} from './planhat-records'
import {sheetFields} from './carried'
import {sheetRecords} from './sheet-records'
import {calendarDay,provenOrder,timeZone} from './dates'
import { csvRows } from './csv'
import {totangoApiRows} from './totango-api'
import {referenceRecords} from './references'
import { sha256 } from '../../modules/import-kit/src/d1/index.ts'
import type { Json, ParsedRecord, ImportMapping } from '../../modules/import-kit/src/d1/index.ts'
import { parseAccount } from '../imports/validation'
import { KIND } from '../imports/source'
import { minorUnitDigits } from '../currencies'
export const migrationSources = ['vitally', 'velaris', 'csv', 'totango', 'churnzero', 'gainsight', 'planhat'] as const
export type MigrationSource = typeof migrationSources[number]
type BundledMigrationSource = Exclude<MigrationSource, 'gainsight'>
export const migrationNamespace = (source: MigrationSource) => `buoy-migrate-${source}-v1`
export const migrationSource = (value: string | null): MigrationSource | undefined => migrationSources.find(source => source === value)
export const migrationTarget = (source: MigrationSource, id: string) => 'migration_' + sha256(JSON.stringify([source, id])).slice(0, 40)
export const fields = ['id','name','renewalDate','noticeDays','renewalEvidence','invoiceTotal','invoiceCurrency','invoiceObservedAt','invoiceDueDate','supportObservedAt','supportReference','openTickets','urgentTickets'] as const
function object(value: unknown): Record<string, unknown> {
 if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an object.')
 return value as Record<string, unknown>
}
const dateFields=['renewalDate','invoiceObservedAt','invoiceDueDate','supportObservedAt']
const churnzeroFields: readonly string[]=[...healthFields,'contractCurrency']
export function realDate(value: unknown, order: unknown, sourceTimestamp=false, zone?: string): string {
 if (typeof value !== 'string') throw new Error('Date must be text.')
 let text = value.trim()
 if(!text)throw new Error('The source has no date here. Add the confirmed date to the export, or leave this record to a person.')
 if(sourceTimestamp)text=calendarDay(text,zone)??text
 const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text)
 let result = text
 if (match && ['day-first','month-first'].includes(String(order))) {
  const [day,month] = order === 'day-first' ? [match[1],match[2]] : [match[2],match[1]]
  result = `${match[3]}-${month.padStart(2,'0')}-${day.padStart(2,'0')}`
 }
 if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || !Number.isFinite(Date.parse(result)) || new Date(result).toISOString().slice(0,10) !== result) throw new Error('Date must be a real calendar date in the selected date order.')
 return result
}
function money(value: unknown, currency: string): number {
 const digits = minorUnitDigits(currency)
 if (digits === undefined) throw new Error('Currency must be an ISO 4217 code with minor units.')
 if (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value.trim())) throw new Error('Invoice amount must be nonnegative decimal text without separators or symbols.')
 const [whole, fraction = ''] = value.trim().split('.')
 if (fraction.length > digits) throw new Error('Invoice amount has too many decimal places for its currency.')
 const amount = BigInt(whole) * 10n ** BigInt(digits) + BigInt(fraction.padEnd(digits,'0') || '0')
 if (amount > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Invoice amount exceeds exact integer minor units.')
 return Number(amount)
}
function rejection(id: string, reason: string, pointer: string): ParsedRecord {
 return {kind:'migration-rejected',sourceId:id,payload:{reason},pointer}
}
export function parseMigration(value: Json, source: BundledMigrationSource): ParsedRecord[] {
 try {
  const bundle = object(value)
  if (Object.keys(bundle).some(key=>!['format','source','dateOrder','timeZone','columns','csv','originalSha256','data','exportText','api','references'].includes(key))) throw new Error('Unsupported migration bundle field.')
  if (bundle.format !== 'buoy-migration-v1' || bundle.source !== source) throw new Error('Choose a matching versioned migration bundle.')
  if (!['iso','day-first','month-first'].includes(String(bundle.dateOrder))) throw new Error('Choose iso, day-first or month-first date order.')
  const zone=timeZone(bundle.timeZone)
  if(bundle.references!==undefined&&source!=='totango')throw new Error('Reference files are supported only for Totango account bundles.')
  const references=referenceRecords(bundle.references)
  if(source==='planhat'){
   if(typeof bundle.exportText!=='string'||sha256(bundle.exportText)!==bundle.originalSha256||[bundle.csv,bundle.data,bundle.api].some(value=>value!==undefined))throw new Error('Send the lists of the Planhat API as one JSON object, with their digest. For the Excel export, the owner uploads the workbook under Imports.')
   return planhatMigration(object(parseJson(bundle.exportText.replace(/^\uFEFF/,''),{artifact:'Planhat export',pointer:''})),object(bundle.columns),zone,id=>migrationTarget(source,id))
  }
  let rows: Record<string,unknown>[], columns: Record<string,unknown>, pointers: string[]
  let exportData: Record<string,unknown> | undefined
  if(bundle.api!==undefined){
   if(!['totango','churnzero'].includes(source)||bundle.csv!==undefined||bundle.data!==undefined||bundle.exportText!==undefined||bundle.originalSha256!==undefined)throw new Error('API bundles cannot contain a second export representation.')
   const parsed=source==='churnzero'?churnzeroApiRows(bundle.api):totangoApiRows(bundle.api);rows=parsed.rows;pointers=parsed.pointers;columns=object(bundle.columns)
   for(const [key,column]of Object.entries(columns)){
    const factors=source==='churnzero'&&key==='churnScoreFactors'&&column&&typeof column==='object'&&!Array.isArray(column)
    const selected=factors?Object.values(column):[column]
    if((!(fields as readonly string[]).includes(key)&&!(source==='churnzero'&&churnzeroFields.includes(key)))||!selected.length||selected.some(value=>typeof value!=='string'||!value.trim()))throw new Error('Invalid API field mapping.')
   }
   const selected=Object.values(columns).flatMap(value=>value&&typeof value==='object'?Object.values(value):[value]);if(new Set(selected).size!==selected.length)throw new Error('Each API source field maps to only one destination field.')
  }else if (source === 'csv' || source === 'totango' || source === 'churnzero'&&bundle.csv!==undefined) {
   if (bundle.data !== undefined || bundle.exportText !== undefined) throw new Error('CSV bundles cannot contain a second export representation.')
   if (typeof bundle.csv !== 'string' || sha256(bundle.csv) !== bundle.originalSha256) throw new Error('Original CSV digest does not match its embedded UTF-8 text.')
   const [header,...data] = csvRows(bundle.csv); columns = object(bundle.columns)
   for (const [key,column] of Object.entries(columns)) {
    const factorColumns=source==='churnzero'&&key==='churnScoreFactors'&&column&&typeof column==='object'&&!Array.isArray(column)
    const journeyColumn=source==='churnzero'&&key==='journeyDefinitions'
    const selected=journeyColumn?[journeyColumns(column).column]:factorColumns?Object.values(column):[column]
    if((!(fields as readonly string[]).includes(key)&&!(source==='churnzero'&&[...churnzeroFields,'journeyDefinitions'].includes(key))&&!(source==='csv'&&(sheetFields as readonly string[]).includes(key)))||!selected.length||selected.some(value=>typeof value!=='string'||!header.includes(value)))throw new Error('Column mapping names an unsupported field or missing header.')
   }
   const selected = Object.entries(columns).flatMap(([key,value])=>key==='journeyDefinitions'?[journeyColumns(value).column]:value&&typeof value==='object'?Object.values(value):[value])
   if (new Set(selected).size !== selected.length) throw new Error('Each selected column maps to only one destination field.')
   rows = data.map(row => row.length === header.length ? Object.fromEntries(header.map((key,i)=>[key,row[i]])) : {__invalidRow:true})
   pointers = data.map((_,i)=>['','csv','rows',i+2].join('/'))
  } else {
   if (bundle.csv !== undefined) throw new Error('Incumbent bundles cannot contain CSV data.')
   if (bundle.exportText !== undefined && (typeof bundle.exportText !== 'string' || sha256(bundle.exportText) !== bundle.originalSha256 || bundle.data !== undefined)) throw new Error('Original export digest is invalid or the bundle has two export representations.')
   if(source==='churnzero'&&typeof bundle.exportText!=='string')throw new Error('ChurnZero JSON bundles require original export text and its digest.')
   const data = object(bundle.exportText === undefined ? bundle.data : source==='churnzero'?parseJson(String(bundle.exportText).replace(/^\uFEFF/,''),{artifact:'ChurnZero export',pointer:''}):JSON.parse(String(bundle.exportText).replace(/^\uFEFF/,'')))
   exportData = data
   if (!Array.isArray(data.accounts) || !data.accounts.length || data.accounts.length > 2000) throw new Error('Export must contain 1 to 2000 accounts.')
   columns = bundle.columns === undefined ? Object.fromEntries(fields.map(field=>[field,field])) : object(bundle.columns)
   for (const [key,column] of Object.entries(columns)) {
    const factors=source==='churnzero'&&key==='churnScoreFactors'&&column&&typeof column==='object'&&!Array.isArray(column)
    const journey=source==='churnzero'&&key==='journeyDefinitions'
    const selected=journey?[journeyColumns(column).column]:factors?Object.values(column):[column]
    if((!(fields as readonly string[]).includes(key)&&!(source==='churnzero'&&[...churnzeroFields,'journeyDefinitions'].includes(key)))||!selected.length||selected.some(value=>typeof value!=='string'||!value.trim()))throw new Error('Invalid export column mapping.')
   }
   const selected=Object.entries(columns).flatMap(([key,value])=>key==='journeyDefinitions'?[journeyColumns(value).column]:value&&typeof value==='object'?Object.values(value):[value])
   if(new Set(selected).size!==selected.length)throw new Error('Each export field maps to only one destination field.')
   rows = data.accounts as Record<string,unknown>[]; pointers = rows.map((_,i)=>['','data','accounts',i].join('/'))
  }
  const isExport=source==='churnzero'&&bundle.csv===undefined
  for (const field of dateFields) if(columns[field])provenOrder(rows.map(row=>(row as Record<string,unknown>|null)?.[String(columns[field])]),bundle.dateOrder)
  const carried=isExport&&exportData?churnzeroRecords(exportData,zone):null
  const sheet=source==='csv'?sheetRecords(rows,columns):null
  for (const field of ['id','name','renewalDate']) if (!columns[field]) throw new Error(`Map the required ${field} column.`)
  const ids = rows.map(row => { try { return String(object(row)[String(columns.id)] ?? '').trim() } catch { return '' } })
  const counts = new Map<string,number>(); ids.forEach(id=>counts.set(id,(counts.get(id)??0)+1))
  const records = rows.map((raw,i): ParsedRecord => {
   const id = ids[i], pointer = pointers[i]
   try {
    const row = object(raw), rawId = row[String(columns.id)]
    if (row.__invalidRow) throw new Error('CSV row has a different number of columns from its header.')
    if (typeof rawId !== 'string' && !(typeof rawId === 'number' && Number.isSafeInteger(rawId))) throw new Error('Source ID must be text or an exact integer.')
    if (!id || id.length > 200 || /[\u0000-\u001f]/.test(id)) throw new Error('Source ID must be nonempty text of at most 200 characters.')
    if (isExport&&row.IsActive!=null&&!stated(row,'IsActive')) throw new Error('This account is closed in ChurnZero and does not arrive as a customer.')
    if (counts.get(id)!==1) throw new Error('Duplicate source ID; every occurrence is rejected.')
    const get = (field: string) => row[String(columns[field])] ?? ''
    const dateValue=(field:string)=>realDate(get(field),bundle.dateOrder,isExport,zone)
    const notice = String(get('noticeDays')).trim()
    // Not stated stays not confirmed. Zero is a term somebody agreed.
    if (notice&&!/^\d+$/.test(notice)) throw new Error('Notice days must be a nonnegative whole number, or empty when not confirmed.')
    const invoiceFields = ['invoiceTotal','invoiceCurrency','invoiceObservedAt','invoiceDueDate']
    const hasInvoice = invoiceFields.some(field => String(get(field)).trim() !== '')
    const currency = String(get('invoiceCurrency')).trim().toUpperCase()
    const supportFields = ['supportObservedAt','supportReference','openTickets','urgentTickets']
    const hasSupport = supportFields.some(field => String(get(field)).trim() !== '')
    const ticketCount = (field: string) => {const value=String(get(field)).trim();if(!/^\d+$/.test(value)||!Number.isSafeInteger(Number(value)))throw new Error('Ticket counts must be exact nonnegative whole numbers.');return Number(value)}
    const support = hasSupport ? {observedAt:dateValue('supportObservedAt'),reference:get('supportReference'),openTickets:ticketCount('openTickets'),urgentTickets:ticketCount('urgentTickets')} : null
    const account = parseAccount({id:migrationTarget(source,id),name:get('name'),renewalDate:dateValue('renewalDate'),noticeDays:notice?Number(notice):null,
     renewalEvidence:String(get('renewalEvidence')).trim()||`Renewal date as stated by ${source} on account ${id}. The export names no contract.`,support,
     billing:hasInvoice ? {observedAt:dateValue('invoiceObservedAt'),reference:`${source} account ${id}`,currency,totalMinor:money(get('invoiceTotal'),currency),creditsMinor:0,allocatedMinor:0,dueDate:dateValue('invoiceDueDate')} : null})
    const migrationHealth=source==='churnzero'?churnzeroHealth(row,columns,id):undefined
    const migrationJourneys=source==='churnzero'?churnzeroJourneys(row,columns.journeyDefinitions,id):undefined
    const moveIn=carried?.present?carried.carry(row,id,get('contractCurrency')):sheet?.carry(row,id)
    const nativeAccount={...account,...(moveIn?{moveIn}:{}),...(migrationHealth?{migrationHealth}:{}),...(migrationJourneys?{migrationJourneys}:{})}
    const used = new Set(Object.entries(columns).flatMap(([key,value])=>key==='journeyDefinitions'?[journeyColumns(value).column]:value&&typeof value==='object'?Object.values(value):[value]).map(String).concat(moveIn&&!sheet?['Id','UserAccountId','TotalContractAmount','PrimaryChurnScoreValue','StartDate','IsActive']:[])), unmapped = Object.keys(row).filter(key=>!used.has(key))
    if(moveIn)sheet?.arrived(moveIn)
    return {kind:KIND,sourceId:id,payload:{account:nativeAccount as unknown as Json,unmapped},pointer}
   } catch (error) {
    // The row number counts in this export only. A person finds the customer by its name.
    const name = String((raw as Record<string,unknown>|null)?.[String(columns.name)] ?? '').trim().slice(0,200)
    return rejection(`row-${i+1}`,(name ? name+': ' : '')+(error instanceof Error ? error.message : 'Invalid migration row.'),pointer)
   }
  })
  const people=sheet?.collection()
  if(people){const {name,...entry}=people;records.unshift({kind:'migration-carried',sourceId:'collection-'+name,payload:{collection:name,...entry,...sheet!.asked},pointer:'/csv'})}
  if (exportData) {
   const joined=carried?.present?carried.collections():[]
   // First, so the review opens with what comes along and who asked for no mail.
   records.unshift(...joined.map(({name,...entry}): ParsedRecord => ({kind:'migration-carried',sourceId:`collection-${name}`,payload:{collection:name,...entry,...(name==='Contact'&&carried?.stops.length?{stops:carried.stops}:{})},pointer:'/data/'+name})))
   for (const [kind,items] of Object.entries(exportData)) if (kind !== 'accounts' && !joined.some(entry=>entry.name===kind)) {
    const count = Array.isArray(items) ? items.length : 1
    records.push({kind:'migration-unmapped',sourceId:`collection-${kind}`,payload:{collection:kind,count,reason:'This record kind is not mapped. No native records or automation are created.'},pointer:['','data',kind.replaceAll('~','~0').replaceAll('/','~1')].join('/')})
   }
  }
  return [...records,...references]
 } catch (error) { return [rejection('bundle',error instanceof Error ? error.message : 'Invalid migration bundle.','')] }
}
const lookups=['UserAccount','Journey','JourneyMilestone','users']
function carriedSummary(payload: Record<string,unknown>): string {
 if (lookups.includes(String(payload.collection))) return `${payload.count} source records: used to name owners, assignees and playbook steps.`
 return [`${payload.count} source records: ${payload.brought} arrive on their customer`,...Object.entries(payload.reasons as Record<string,number>).map(([reason,count])=>`${count} left out, ${reason}`),
  ...(payload.askedForNoSurveys?[`${payload.askedForNoSurveys} asked for no surveys: this is carried, and no survey goes to them from here`]:[])].join('; ')+'.'
}
export const migrationMapping: ImportMapping = {version:'migration-v1',map(record) {
 const payload = object(record.payload)
 if (record.kind === 'migration-rejected') return {effects:[],rejection:String(payload.reason)}
 if (record.kind === 'migration-reference') return {effects:[],unmapped:(payload.fields as string[]).map(field=>({field:String(payload.name)+'#'+field,reason:String(payload.kind)+': source element retained without native mapping; no playbook or automation is created. A genuine definition schema and supported mapping remain required.'}))}
 if (record.kind === 'migration-carried') return {effects:[],unmapped:[{field:String(payload.collection),reason:carriedSummary(payload)}]}
 if (record.kind === 'migration-unmapped') return {effects:[],unmapped:[{field:String(payload.collection),reason:`${payload.count} source records: ${payload.reason}`}]}
 if (record.kind !== KIND) return {effects:[],rejection:'Unsupported migration record.'}
 return {effects:[{targetKind:KIND,targetId:String(object(payload.account).id),value:payload.account as Json}],
  unmapped:[...(payload.unmapped as string[]).map(field=>({field,reason:'Kept with the import. Buoy has no place of its own for this field.'})),...((object(payload.account).migrationJourneys??[]) as import('./churnzero-journeys').PausedJourneyDraft[]).flatMap(journey=>journey.unmapped.map(item=>({field:journey.sourceColumn+'#'+journey.sourceId+item.pointer,reason:item.reason})))]}
}}
