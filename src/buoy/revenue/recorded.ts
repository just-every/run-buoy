import type {ConfirmedContract} from './types'

/** One recorded version of a customer's terms. Versions are never rewritten. */
export interface Stated {id:string;recordedAt:string;/** The account's last record, which settles two in one instant. */last?:number;contract:Pick<ConfirmedContract,'contractStart'|'contractEnd'|'corrects'>&{source:{reference:string;confirmedOn:string}}}
export const recorded=(a:Stated,b:Stated)=>a.recordedAt.localeCompare(b.recordedAt)||(a.last??0)-(b.last??0)||a.id.localeCompare(b.id)
/** The same paper recorded again for the same first day. The last record of it counts, also when it corrects the confirmation date. */
export const restated=(later:Stated,earlier:Stated)=>later.contract.contractStart===earlier.contract.contractStart&&later.contract.source.reference===earlier.contract.source.reference&&recorded(later,earlier)>0
