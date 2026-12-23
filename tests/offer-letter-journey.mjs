import assert from 'node:assert/strict'

const plain=html=>html.replace(/&(amp|lt|gt|quot|#39);/g,(_,name)=>({amp:'&',lt:'<',gt:'>',quot:'"','#39':"'"})[name])
const formOf=(html,id)=>{
 const form=html.match(new RegExp('<form id="'+id+'".*?</form>','s'))?.[0]
 return form&&Object.fromEntries([...form.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)].map(([,name,value])=>[name,plain(value)]))
}

/** The owner reads the offer, the person, the sum and every word on one page, and answers once. */
export async function offerLetter(lab){
 const {app,api,mails,time,read,customer,settings}=lab
 await settings({templates:{'check-in':{subject:'Your {{account.name}} renewal',body:'Hello {{contact.name}},\n{{offer.price}} for {{offer.start}} to {{offer.end}}.\nLab Supply, 1 Quay Road'}}})
 const records=async()=>(await api('/renewals')).records,of=async id=>(await records()).find(r=>r.id===id)
 // A browser that opens a page names no origin.
 const get=async path=>(await app.dispatch(new Request(app.origin+path,{headers:{cookie:app.cookie}}))).text()
 const press=(fields,cookie=app.cookie)=>app.dispatch(new Request(app.origin+'/app/renewals/letter',{method:'POST',headers:{cookie,origin:app.origin,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams(fields)}))
 // The agent fills in the link that the renewal gives it.
 const link=async(renewal,values)=>{
  const {letter}=(await read(renewal.id)).permit,given={amountMinor:'1260000','monthly|annual|term':'annual',months:'12',reference:'Same plan, 5% up',name:'Ada '+renewal.accountId,
   email:renewal.accountId+'@customer.example.test','check-in|review':'check-in','how you know they want it':'Asked for it on the phone',...values}
  return letter.replace(app.origin,'').replace(/\{([^}]+)\}/g,(_,name)=>encodeURIComponent(given[name]))
 }

 const calm=await customer('letter',undefined,41,false),before=mails.length,page=await get(await link(calm))
 for(const part of ['$12,600 for 12 months','Same plan, 5% up','Ada letter','letter@customer.example.test','Asked for it on the phone','12,600 USD for ','Lab Supply, 1 Quay Road','Nothing is saved or sent yet'])assert.ok(plain(page).includes(part),part)
 assert.deepEqual([mails.length,(await of(calm.id)).offer],[before,null],'Reading saves nothing')
 const fields=formOf(page,'offer-letter')
 // New wording, or another sum than the one shown, is not what was agreed.
 await settings({templates:{'check-in':{subject:'New words',body:'{{contact.name}}: {{offer.price}}'}}})
 const changed=await press(fields),shown=await changed.text()
 assert.equal(changed.status,409)
 assert.ok(shown.includes('Nothing was saved or sent')&&shown.includes('Subject: New words'))
 const read_=formOf(shown,'offer-letter')
 assert.equal((await press({...read_,amount:'1'})).status,409)
 assert.deepEqual([mails.length,(await of(calm.id)).offer],[before,null])
 // One answer. A second press of the same button is no second message.
 const answers=await Promise.all([press(read_),press(read_)]),again=await press(read_)
 assert.equal(answers.filter(a=>a.status===303&&/handed%20to|handed\+to/.test(a.headers.get('location'))).length,1)
 assert.notEqual(again.status,303)
 assert.deepEqual([mails.length,mails.at(-1).to,mails.at(-1).subject],[before+1,'letter@customer.example.test','New words'])
 assert.ok(mails.at(-1).text.startsWith('Ada letter: 12,600 USD'))
 const {offer}=await of(calm.id),{delivery}=await read(calm.id)
 assert.deepEqual([offer.termMinor,offer.sent.reference,delivery.status],[1260000,'Message '+delivery.deliveryId,'accepted'])

 // Someone who asked for no more mail gets none, and no offer is saved on the way.
 const stopped=await customer('silent',undefined,42,false),last=mails.at(-1)
 assert.equal((await lab.press(last,'response=stop')).status,200)
 const refused=await get(await link(stopped,{name:'Ada letter',email:'letter@customer.example.test'}))
 assert.ok(refused.includes('asked for no mail')&&!formOf(refused,'offer-letter'))
 assert.deepEqual([mails.length,(await of(stopped.id)).offer],[before+1,null])
 time.now+=1000
}
