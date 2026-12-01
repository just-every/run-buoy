import assert from 'node:assert/strict'
import {chromium} from '@playwright/test'
import {playConfig,playFixture} from './play-fixture.mjs'

const {app,api,ownerId,create,state}=await playFixture({
 secure:false,bindings:()=>({MAIL_PROVIDER:'development'}),
})
let browser
try{
 const accountId=await create('nps-browser')
 const contact=await api('/customer-people','POST',{kind:'contact',name:'Browser survey contact',accountIds:[accountId],source:'Confirmed contact directory'})
 const book=await api('/playbooks','POST',{config:playConfig(ownerId)})
 browser=await chromium.launch({headless:true})
 const staff=await browser.newContext({javaScriptEnabled:false,viewport:{width:390,height:900}})
 await staff.addCookies(app.cookie.split('; ').map(pair=>{
  const [name,...rest]=pair.split('=')
  return {name,value:rest.join('='),url:app.origin}
 }))
 const account=await staff.newPage()
 await account.goto(app.origin+'/app/accounts/'+accountId)
 await account.locator('#nps-invitation > summary').click()
 await account.getByLabel('Contact',{exact:true}).selectOption(contact.id)
 await account.getByLabel('Confirmed recipient email').fill('browser-nps@example.test')
 await account.getByLabel('Detractor playbook').selectOption(book.id)
 await account.getByRole('button',{name:'Send NPS invitation'}).click()
 const surveyPath=await account.getByRole('link',{name:'Open survey form'}).getAttribute('href')
 assert.ok(surveyPath?.startsWith('/survey/'))
 const guest=await browser.newContext({javaScriptEnabled:false,viewport:{width:390,height:900}})
 const survey=await guest.newPage()
 await survey.goto(new URL(surveyPath,app.origin).href)
 await survey.getByLabel('Your score (0–10)').fill('3')
 await survey.getByRole('button',{name:'Submit survey'}).click()
 await survey.getByRole('heading',{name:'Thank you for your feedback'}).waitFor({timeout:10000})
 assert.equal((await state(accountId)).runs.length,1)
}finally{
 await browser?.close()
 await app.close()
}
console.log('Anonymous NPS form and staff invitation passed in mobile Chromium with JavaScript disabled.')
