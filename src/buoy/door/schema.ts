import type {JsonSchemaObject} from '../../modules/agent-door/index.ts'
export const string={type:'string',minLength:1,maxLength:1000} as const
export const identifier={type:'string',minLength:1,maxLength:100} as const
export function objectSchema(properties:JsonSchemaObject['properties'],required:string[]=[]):JsonSchemaObject{
 return {type:'object',properties,required,additionalProperties:false}
}
const day={type:'string',format:'date'} as const
/** Terms a customer agreed to, the same for a first record, a correction and the terms a renewal brings. */
export const contractSchema=objectSchema({currency:{type:'string',pattern:'^[A-Z]{3}$'},contractStart:{...day,description:'First day the contract covers.'},contractEnd:{...day,description:'Last day the contract covers, inclusive.'},
 lines:{type:'array',maxItems:100,items:objectSchema({product:{...string,maxLength:200},quantity:{type:'integer',minimum:1},amountMinor:{type:'integer',minimum:0},frequency:{enum:['monthly','annual']},entitlements:{type:'string',maxLength:2000}},['product','quantity','amountMinor','frequency','entitlements'])},
 source:objectSchema({reference:string,confirmedOn:{...day,description:'Day the source confirmed the terms, such as the signing day.'}},['reference','confirmedOn'])},['currency','contractStart','contractEnd','lines','source'])
/** Only a record of its own can correct earlier terms. Terms that answer a renewal always follow the renewed ones. */
export const correctableContractSchema=objectSchema({...contractSchema.properties,
 corrects:{...day,description:'Only when this paper corrects terms already recorded: the contractStart they are recorded with now. These terms then take their place from the start, whenever the correcting paper was signed.'}},contractSchema.required)
export const datesConfirmed={type:'boolean',description:'Leave out. Only after Buoy asked about the year of these dates and the signed paper really states it: true.'} as const
export const proposalOutput=objectSchema({id:identifier,accountId:identifier,kind:{enum:['playbook','renewal']},payload:{type:'object'},approval:{type:'array',items:{type:'string'}},status:{const:'prepared'}},['id','accountId','kind','payload','status'])
export const experimentOutput={type:'object',required:['id','revision','status'],properties:{id:identifier,revision:string,status:{enum:['proposed','approved']}}}
