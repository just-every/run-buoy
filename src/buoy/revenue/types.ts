export interface RecurringLine {
 id:string;product:string;quantity:number;amountMinor:number;
 frequency:'monthly'|'annual';entitlements:string
}
export interface ConfirmedContract {
 currency:string;contractStart:string;contractEnd:string;lines:RecurringLine[];
 source:{reference:string;confirmedOn:string}
}
export interface RenewalTermValues {
 noticeDays:number;
 autoRenew:boolean;
 priceUplift:string;
 terminationRights:string;
}
export interface PaperworkConfirmation {confirmedBy:string;confirmedByName:string;confirmedAt:string}
export type RenewalPaperwork = {
 [K in keyof RenewalTermValues]?: PaperworkConfirmation & {value:RenewalTermValues[K];reference:string}
} & {signature?:PaperworkConfirmation & {signedOn:string;documentUrl:string};offer?:PaperworkConfirmation & RenewalOffer & {reference:string}}
/** What the company decided to propose, before the customer answers. */
export type RenewalOffer={decision:'do-not-offer'}|{decision:'offer';currency:string;amountMinor:number;frequency:'monthly'|'annual';months:number}
export type RevenueSourceKind='person-confirmed'|'agent-recorded'|'billing'|'crm'|'warehouse'|'file'
export interface ContractVersion {
 id:string;accountId:string;revision:string;sourceKind:RevenueSourceKind;
 contract:ConfirmedContract;recordedBy:string;recordedAt:string
}
export interface Revenue {
 reporting?:ReturnType<typeof import('./fx').reportingRevenue>;
 arrMinor:number|null;mrrMinor:number|null;currency:string|null;
 mrrExact:{numeratorMinor:number;denominator:12}|{numeratorMinor:string;denominator:string}|null;
 mrrRounding:'half-up to whole native minor unit';
 products:string[]|null;seats:number|null;
 contractStart:string|null;contractEnd:string|null;
 sourceKind:RevenueSourceKind|null;reference:string|null;confirmedOn:string|null;
 status:'missing'|'scheduled'|'active'|'expired';
 freshness:'missing'|'current'|'stale';staleAfterDays:number;
 amountMeaning:'Line amountMinor is the total for its billing period, not a unit price'
}
export interface RevenueAccount {
 accountId:string;name:string;revision:string;versionId:string|null;contractRevision:string|null;
 sourceKind:RevenueSourceKind|null;contract:ConfirmedContract|null;recordedBy:string|null;recordedAt:string|null;
 revenue:Revenue
}
export type RevenueValues=Record<string,string|number|null>
