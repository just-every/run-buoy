const NAMES:Record<string,string>={'renewed-with-expansion':'renewed for more','renewed-with-contraction':'renewed for less'}
/** What a page calls a recorded answer. Records and agents keep its exact name. */
export const outcomeName=(outcome:string|null|undefined)=>outcome?NAMES[outcome]??outcome:''
