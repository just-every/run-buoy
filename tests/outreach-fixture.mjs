// Public owner setup, shared by the policy journey and the loopback case.
export async function permit(call,accountId){
 const renewal=async()=>(await call('/renewals')).records.find(row=>row.accountId===accountId)
 const row=await renewal()
 await call('/renewals/'+row.id,'PUT',{revision:row.revision,stage:row.stage,ownerId:null,forecast:'at-risk',riskReasons:['Open incident']})
 const people=()=>call('/customer-people')
 if(!(await people()).definitions.some(d=>d.key==='renewal_outreach'))
  await call('/customer-fields','POST',{key:'renewal_outreach',label:'Permitted renewal and template',type:'text'},201)
 const {id}=await call('/customer-people','POST',{kind:'contact',name:'Fixture contact',accountIds:[accountId],source:'Customer directory'},201)
 const contact=async()=>(await people()).records.find(row=>row.id===id)
 await call('/customer-people/'+id+'/fields','PUT',{revision:(await contact()).revision,values:{renewal_outreach:row.id+':check-in'},sourceAccountId:accountId,source:'Explicit permission for this check-in'})
 return {renewalId:row.id,renewalRevision:(await renewal()).revision,contactRevision:(await contact()).revision,template:'check-in'}
}
