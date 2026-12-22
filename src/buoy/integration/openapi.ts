const accountSchema={type:'object',additionalProperties:false,required:['id','name','renewalDate','noticeDays','renewalEvidence','billing','support'],properties:{
 id:{type:'string',pattern:'^[A-Za-z0-9_-]{1,64}$'},name:{type:'string',minLength:1,maxLength:200},renewalDate:{type:'string',format:'date'},noticeDays:{type:['integer','null'],minimum:0,maximum:3650,description:'Days of notice before renewal. null when nobody has confirmed it.'},renewalEvidence:{type:'string',minLength:1,maxLength:500},revision:{type:'string'},
 billing:{oneOf:[{type:'null'},{type:'object',additionalProperties:false,required:['observedAt','reference','currency','totalMinor','creditsMinor','allocatedMinor','dueDate'],properties:{observedAt:{type:'string',format:'date'},reference:{type:'string',maxLength:500},currency:{type:'string',description:'ISO 4217 code; integer minor units follow its exponent.'},totalMinor:{type:'integer',minimum:0},creditsMinor:{type:'integer',minimum:0},allocatedMinor:{type:'integer',minimum:0},dueDate:{type:'string',format:'date'},
  failedPayment:{description:'The latest failed payment on this invoice. An at-risk signal while the invoice has a balance. Omit to keep the recorded one on the same invoice; null removes it.',oneOf:[{type:'null'},{type:'object',additionalProperties:false,required:['on','reason'],properties:{on:{type:'string',format:'date'},reason:{type:'string',minLength:1,maxLength:200}}}]}
 }}]},
 subscription:{description:'What the billing tool shows about the subscription, with its own observation date. Omit to keep the recorded one; null removes it. A cancellation or a lower annual amount is an at-risk signal while reported. An approved renewal is confirmed by billing once a term starting on or after the renewal date has begun by observedAt.',oneOf:[{type:'null'},{type:'object',additionalProperties:false,required:['observedAt','reference','currency','arrMinor','termStart','termEnd'],properties:{
  observedAt:{type:'string',format:'date'},reference:{type:'string',minLength:1,maxLength:500},currency:{type:'string',description:'ISO 4217 code; integer minor units follow its exponent.'},
  arrMinor:{type:'integer',minimum:0,description:'Annual recurring amount after any reported change.'},termStart:{type:'string',format:'date'},termEnd:{type:'string',format:'date',description:'After termStart.'},
  change:{description:'The change that produced arrMinor.',oneOf:[{type:'null'},{type:'object',additionalProperties:false,required:['on','fromArrMinor'],properties:{on:{type:'string',format:'date'},fromArrMinor:{type:'integer',minimum:0}}}]},
  endsOn:{description:'The day a recorded cancellation ends the subscription.',oneOf:[{type:'null'},{type:'string',format:'date'}]}
 }}]},
 support:{oneOf:[{type:'null'},{type:'object',additionalProperties:false,required:['observedAt','reference','openTickets','urgentTickets'],properties:{
  observedAt:{type:'string',format:'date'},reference:{type:'string',maxLength:500},openTickets:{type:'integer',minimum:0},urgentTickets:{type:'integer',minimum:0},
  defectIds:{type:'array',maxItems:20,description:'Active support issue IDs, matched case-sensitively across accounts.',items:{type:'string',maxLength:80,pattern:'^[A-Za-z0-9][A-Za-z0-9_.:/#-]*$'}}
 }}]}
}}
// Source custody is returned on reads and is never accepted by account writes.
const observationNumber={type:['number','null']}
const migrationHealthSchema={type:'object',readOnly:true,additionalProperties:false,required:['source','sourceId','score','factors','fields'],properties:{
 source:{const:'churnzero'},sourceId:{type:'string',minLength:1,maxLength:200},score:observationNumber,
 factors:{type:'object',minProperties:1,maxProperties:200,additionalProperties:observationNumber},
 fields:{type:'object',additionalProperties:false,required:['score','factors'],properties:{score:{type:'string'},factors:{oneOf:[{type:'string'},{type:'object',additionalProperties:{type:'string'}}]}}}
}}
const migrationJourneysSchema={type:'array',readOnly:true,maxItems:32,items:{type:'object',additionalProperties:false,
 required:['id','source','sourceAccountId','sourceId','name','state','sourceColumn','mapping','definition','steps','unmapped'],properties:{
  id:{type:'string'},source:{const:'churnzero'},sourceAccountId:{type:'string'},sourceId:{type:'string'},name:{type:'string'},state:{const:'paused'},
  sourceColumn:{type:'string'},mapping:{type:'object'},definition:{type:'object'},
  steps:{type:'array',items:{type:'object',required:['sourceId','position','definition'],properties:{sourceId:{type:'string'},position:{type:'integer',minimum:0},definition:{type:'object'}}}},
  unmapped:{type:'array',items:{type:'object',required:['pointer','reason'],properties:{pointer:{type:'string'},reason:{type:'string'}}}},
  structure:{type:'object',required:['schema','description','expectedDays','progress','milestones'],properties:{schema:{const:'churnzero-journey-v1'},description:{type:['string','null']},expectedDays:{type:['integer','null']},progress:{type:'object'},milestones:{type:'array',items:{type:'object'}}}}
 }}}
const accountReadSchema={...accountSchema,properties:{...accountSchema.properties,migrationHealth:migrationHealthSchema,migrationJourneys:migrationJourneysSchema}}
const json=(schema:unknown)=>({'application/json':{schema}})
const error={description:'Request refused; JSON error explains the required repair.',content:json({type:'object',required:['error'],properties:{error:{type:'string'}}})}
const errors={'400':error,'401':error,'403':error,'404':error,'409':error,'413':error,'415':error,'429':{...error,headers:{'Retry-After':{description:'Whole seconds until the next UTC minute.',schema:{type:'integer',minimum:1}}}}}
const write=(update=false)=>({
 security:[{IntegrationToken:[]}],description:'Requires accounts.write and an explicit account ID grant or an all-accounts grant. Requests are atomic with their replay receipt and audit. A replay returns the original ID and revision, even after a later edit.',
 parameters:[...(update?[{name:'id',in:'path',required:true,schema:{type:'string'}}]:[]),{name:'Idempotency-Key',in:'header',required:true,schema:{type:'string',pattern:'^[A-Za-z0-9._-]{1,128}$'}}],
 requestBody:{required:true,content:json(update?{...accountSchema,required:[...accountSchema.required,'revision']}:accountSchema)},
 responses:{[update?'200':'201']:{description:'Committed account reference.',content:json({type:'object',required:['id','revision'],properties:{id:{type:'string'},revision:{type:'string'}}})},...errors}
})
const healthReading={type:'object',required:['score','band'],additionalProperties:false,properties:{
 score:{type:['number','null'],minimum:0,maximum:100},band:{enum:['at-risk','watch','healthy','unknown']}
}}
const healthChanged={type:'object',required:['id','type','occurredAt','accountId','previous','current'],additionalProperties:false,properties:{
 id:{type:'string',pattern:'^[a-f0-9]{32}$'},type:{const:'health.changed'},occurredAt:{type:'string',format:'date-time'},
 accountId:{type:'string'},previous:healthReading,current:healthReading
}}
export const openapi={openapi:'3.1.0',info:{title:'Buoy integration API',version:'1.0.0',description:'Scoped account reads and writes and local development health-change webhooks. API-001 remains partial.'},servers:[{url:'/api/buoy/v1'}],components:{securitySchemes:{IntegrationToken:{type:'http',scheme:'bearer',description:'Owner-issued server token. No browser Origin or Fetch Metadata permitted.'}},schemas:{Account:accountReadSchema,AccountWrite:accountSchema,HealthChanged:healthChanged}},paths:{
 '/accounts':{get:{security:[{IntegrationToken:[]}],description:'Requires accounts.read. Only granted accounts are included; an all-accounts grant includes future accounts, ordered lexically by ID.',parameters:[{name:'limit',in:'query',schema:{type:'integer',minimum:1,maximum:100,default:50}},{name:'after',in:'query',schema:{type:'string'}}],responses:{'200':{description:'Page of scoped accounts.',content:json({type:'object',properties:{items:{type:'array',items:accountReadSchema},next:{type:['string','null']}}})},...errors}},post:write()},
 '/accounts/{id}':{get:{security:[{IntegrationToken:[]}],parameters:[{name:'id',in:'path',required:true,schema:{type:'string'}}],description:'Requires accounts.read and an explicit account ID grant or an all-accounts grant.',responses:{'200':{description:'Current account snapshot.',content:json(accountReadSchema)},...errors}},put:write(true)}
},webhooks:{'health.changed':{post:{
 description:'Configure a loopback receiver as the owner in Audit in local development. A published score or band change for a selected account is POSTed on the hourly schedule. Retries use the same event ID and body.',
 parameters:[
  {name:'Buoy-Event-Id',in:'header',required:true,description:'Stable event ID for receiver deduplication.',schema:{type:'string'}},
  {name:'Buoy-Timestamp',in:'header',required:true,description:'Unix seconds at signing time.',schema:{type:'string',pattern:'^[0-9]+$'}},
  {name:'Buoy-Signature',in:'header',required:true,description:'v1= followed by lowercase HMAC-SHA256 hex of timestamp + "." + event ID + "." + raw request body.',schema:{type:'string',pattern:'^v1=[a-f0-9]{64}$'}}
 ],
 requestBody:{required:true,content:json({$ref:'#/components/schemas/HealthChanged'})},
 responses:{'2XX':{description:'Delivery accepted.'},default:{description:'Unsuccessful delivery. Buoy retries up to three times.'}}
}}}}
