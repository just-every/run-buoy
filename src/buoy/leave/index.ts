import {Hono} from 'hono'
import type {Bindings} from '../../auth.server'
import {auditRecord} from '../audit-records'
import {authority,guard,insist,stmt,type Actor} from '../core'
import {csvText} from '../csv'
import {companyFiles,type CompanyFile} from './files'
import {companyRecords} from './records'

async function companyFile(db:D1Database,actor:Actor,name:string,headOnly:boolean){
 insist(actor.kind==='person'&&actor.role==='owner','Only the owner can take the company’s records out.',403)
 insist(Object.hasOwn(companyFiles,name),'There is no such file.',404)
 if(headOnly)return ''
 const csv=csvText(companyFiles[name as CompanyFile](await companyRecords(db)))
 await db.batch([
  authority(db,actor,true),guard(db,"EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active')",actor.id),
  auditRecord(db,actor,'data.exported','company-file:'+name),stmt(db,'DELETE FROM buoy_assertions')])
 return csv
}

export const leaveApi=new Hono<{Bindings:Bindings;Variables:{actor:Actor}}>()
leaveApi.get('/api/buoy/company-files/:file{[a-z]+\\.csv}',async c=>{
 const file=c.req.param('file')
 return c.body(await companyFile(c.env.DB,c.get('actor'),file.slice(0,-4),c.req.method==='HEAD'),200,{
  'content-type':'text/csv; charset=utf-8','content-disposition':`attachment; filename=buoy-${file}`,'cache-control':'no-store','x-content-type-options':'nosniff'})
})
