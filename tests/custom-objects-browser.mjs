import assert from 'node:assert/strict'
import {chromium} from '@playwright/test'
import {customObjectFixture} from './custom-objects-journey.mjs'
import {startWorker} from './worker.mjs'
import {submit} from './a11y-checks.mjs'

const app=await startWorker()
try{
 const {call,json,admin,csm,own,outside}=await customObjectFixture(app)
 const browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']})
 try{
  for(const width of [1440,390]){
   const context=await browser.newContext({viewport:{width,height:1000},ignoreHTTPSErrors:true})
   const setSession=async cookie=>{
    await context.clearCookies()
    await context.addCookies(cookie.split('; ').map(pair=>{
     const [name,...parts]=pair.split('=')
     return {name,value:parts.join('='),url:app.origin}
    }))
   }
   try{
    const name=width===1440?'Product Instance':'Product Instance Mobile'
    const externalId='inst-ui-'+width
    await setSession(admin)
    const page=await context.newPage()
    await page.goto(app.origin+'/app/fields')
    const settings=page.locator('#custom-object-settings')
    await settings.getByText('Define a custom object',{exact:true}).click()
    const define=settings.locator('form')
    if(width===390)await define.getByLabel('Object name').fill(name)
    await submit(page,define.getByRole('button',{name:'Create custom object'}))
    const object=(await json(await call('/custom-objects'))).objects.find(row=>row.name===name)
    assert.ok(object)
    await setSession(csm)
    await page.goto(app.origin+'/app/accounts/'+own+'#custom-objects')
    const panel=page.locator('#custom-objects')
    const section=panel.locator('section[aria-labelledby="custom-object-'+object.id+'"]')
    await section.getByText('Add '+name,{exact:true}).click()
    const add=section.locator('form')
    await add.getByLabel('External ID').fill(externalId)
    await add.getByLabel('Environment').selectOption('Staging')
    await add.getByLabel('Active seats').fill('12')
    await add.getByLabel('Last deploy date').fill('2026-11-27')
    await add.getByLabel('Source reference').fill('Customer deployment receipt')
    await submit(page,add.getByRole('button',{name:'Save record'}))
    const record=section.locator('li.record').filter({has:page.getByRole('heading',{name:externalId,exact:true})})
    assert.equal(await record.count(),1)
    await record.getByText('Edit '+externalId,{exact:true}).click()
    const edit=record.locator('form')
    assert.equal(await edit.getByLabel('Environment').inputValue(),'Staging')
    await edit.getByLabel('Active seats').fill('9007199254740992')
    await edit.getByLabel('Source reference').fill('Reviewed seat inventory')
    await submit(page,edit.getByRole('button',{name:'Save changes'}))
    assert.match(await page.locator('#form-error').innerText(),/finite safe number/)
    await edit.getByLabel('Active seats').fill('19')
    await submit(page,edit.getByRole('button',{name:'Save changes'}))
    assert.equal(await record.count(),1)
    await record.getByText('Field history',{exact:true}).click()
    const history=record.locator('details[open]')
    assert.match(await history.innerText(),/Previous: 12 · New: 19/)
    assert.match(await history.innerText(),/Reviewed seat inventory/)
    await section.getByText('Add '+name,{exact:true}).click()
    const upsert=section.getByRole('button',{name:'Save record'}).locator('..')
    await upsert.getByLabel('External ID').fill(externalId)
    await upsert.getByLabel('Active seats').fill('21')
    await upsert.getByLabel('Source reference').fill('Latest seat inventory')
    await submit(page,upsert.getByRole('button',{name:'Save record'}))
    assert.equal(await record.count(),1)
    await record.getByText('Edit '+externalId,{exact:true}).click()
    assert.equal(await edit.getByLabel('Environment').inputValue(),'Staging')
    await record.getByText('Field history',{exact:true}).click()
    assert.match(await record.getByText('Previous: 19 · New: 21').innerText(),/Previous: 19 · New: 21/)
    assert.equal(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth),true)

    await json(await call('/accounts/'+outside+'/custom-objects/'+object.id,'PUT',{externalId:'outside-UI-'+width,values:{environment:'Production'},source:'Outside deployment receipt'}))
    const denied=await page.goto(app.origin+'/app/accounts/'+outside)
    assert.equal(denied.status(),404)
    assert.equal(await page.locator('#custom-objects').count(),0)
    assert.doesNotMatch(await page.locator('main').innerText(),/outside-UI|Outside deployment receipt/)
   }finally{await context.close()}
  }
 }finally{await browser.close()}
}finally{await app.close()}
console.log('ACCOUNT-006 native definition, typed records, history and CSM account scope passed at 1440 and 390.')
