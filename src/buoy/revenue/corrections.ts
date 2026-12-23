import {recorded,restated,type Stated} from './recorded'

/**
 * What versions that name the terms they correct do to the record. A correction
 * takes every earlier version of the terms it names out of the record, and counts
 * from the day those were agreed: they were wrong from the start, so figures for
 * past days do not depend on when the correcting paper was signed.
 */
export function corrections<Version extends Stated>(versions:readonly Version[]){
 const agreed=new Map<Version,string>(),corrected=new Set<Version>(),earlier:Version[]=[]
 const restatedAmong=(among:readonly Version[],version:Version)=>among.some(other=>restated(other,version))
 for(const version of [...versions].sort(recorded)){
  const {corrects=earlier.findLast(v=>v.contract.corrects&&restated(version,v))?.contract.corrects,source}=version.contract
  const named=corrects?earlier.filter(v=>v.contract.contractStart===corrects):[]
  for(const was of named)corrected.add(was)
  agreed.set(version,named.filter(was=>!restatedAmong(named,was)).map(was=>agreed.get(was)!).reduce((a,b)=>a<b?a:b,source.confirmedOn))
  earlier.push(version)
 }
 return {corrected,restatedAmong,agreedOn:(version:Version)=>agreed.get(version)!}
}
