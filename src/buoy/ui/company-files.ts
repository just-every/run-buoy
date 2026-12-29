import type {CompanyFile} from '../leave/files'
import {section} from './html'

const files:Record<CompanyFile,string>={
 customers:'Customers, who looks after them, their last covered day, latest invoice and support tickets',
 people:'People at your customers, and who asked for no mail or no surveys',
 contracts:'What each customer pays, with every earlier version',
 renewals:'Offers, signatures and recorded decisions. Counted identifies distinct terms. Check Open question for conflicting decisions or contract rates. Their amount after renewal is blank',
 work:'Tasks, done and open',
 notes:'Notes, judgements and handovers',
 messages:'Messages to customers, and their answers',
}
export const companyFilesPanel=()=>section('Take your records to another product','<p>Seven files that a spreadsheet or another product can read, with the records as they are now. Changing or deleting a file changes nothing here.</p>'
 +Object.entries(files).map(([name,holds])=>`<p><a href="/api/buoy/company-files/${name}.csv">${holds} (CSV)</a></p>`).join('')
 +'<p>Give whoever takes over the people file first, so that nobody who asked for no mail hears from you again. Money received stays with your bank or billing service: Buoy holds the latest invoice of each customer, not payments one by one.</p>','company-files')
