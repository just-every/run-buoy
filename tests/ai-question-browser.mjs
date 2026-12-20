import assert from 'node:assert/strict'
import {scriptedQuestions} from './ai-question-edge.mjs'
import {submit} from './a11y-checks.mjs'

// Check what Chromium requested on the source page as well as what the new tab rendered.
// A response can precede the page event, and a newly reported tab can still be blank.
export async function checkCitationTab(link,check,{readJson=false}={}){
 const context=link.page().context()
 const url=await link.evaluate(anchor=>anchor.href)
 const source=await context.newCDPSession(link.page())
 try{
  await source.send('Page.enable')
  let navigation
  source.once('Page.frameRequestedNavigation',event=>{navigation=event})
  // For body comparisons, attach before Chromium sends the initial request and
  // read at response time. The browser can discard the resource by the time the tab renders.
  if(readJson)await context.route(url,route=>route.continue(),{times:1})
  const [{response,body},tab]=await Promise.all([
   context.waitForEvent('response',response=>response.request().isNavigationRequest())
    .then(async response=>({response,body:readJson?await response.json():undefined})),
   context.waitForEvent('page'),
   link.click({button:'middle'}),
  ])
  try{
   assert.equal(navigation?.disposition,'newTab')
   assert.equal(navigation.url,url)
   assert.equal(response.status(),200)
   // A blank tab has a body too. Wait for content instead of a load event that can be missed.
   await tab.locator('body').filter({hasText:/\S/}).waitFor()
   const navigations=(await tab.requests()).filter(request=>request.isNavigationRequest())
   assert.equal(navigations.length,1,'Citation must open directly without a redirect')
   assert.ok(navigations[0]===response.request(),'The response must belong to the new tab’s navigation')
   await check(tab,response,body)
  }finally{await tab.close()}
 }finally{await source.detach()}
}

export async function scriptedQuestionBrowser({fixture,page:reader,person,api,proof}){
 for(const accountId of ['synthetic-buoy-8002','synthetic-buoy-8020'])await api('/accounts/'+accountId+'/owner','PUT',{ownerId:person.id})
 fixture.setScripted(true)
 try{
  for(const role of ['csm','support']){
   await api('/roles/assignments','PUT',{revision:(await api('/roles')).revision,personId:person.id,roleId:role,scope:{kind:'own'}})
   // Keep each role's tabs and network events in its own context, signed in as the same reader.
   const context=await reader.context().browser().newContext({
    viewport:reader.viewportSize(),ignoreHTTPSErrors:true,storageState:await reader.context().storageState(),
   })
   try{
    const page=await context.newPage()
    for(const generated of [false,true])for(const [index,question] of scriptedQuestions.entries()){
     await page.goto(fixture.app.origin+'/app/ai',{waitUntil:'networkidle'})
     const form=page.locator('#ai-question')
     await form.getByLabel('Question',{exact:true}).fill(question)
     if(generated)await form.getByLabel('Generate an answer with supporting records',{exact:true}).check()
     await form.getByLabel('Send the selected permitted evidence for this request',{exact:true}).check()
     await submit(page,form.getByRole('button',{name:'Ask with citations',exact:true}))
     assert.equal(await page.getByRole('alert').count(),0)
     const result=page.locator('section').filter({has:page.getByRole('heading',{name:'Request result',exact:true})})
     const text=await result.innerText()
     assert.match(text,/executive contacts/);assert.doesNotMatch(text,/Outside Coastal/)
     if(generated){
      const expected=[['Harbour risk assessment: {"status":"at-risk"}'],['Next-quarter renewal: {"renewalDate":"2027-02-15"}'],[
       'Meeting preparation: {"name":"Visible Harbour"}','Meeting preparation: {"renewalDate":"2026-12-31"}','Meeting preparation: {"status":"at-risk"}',
       'Meeting preparation: {"name":"Selected Harbour"}','Meeting preparation: {"renewalDate":"2027-02-15"}','Meeting preparation: {"status":"at-risk"}',
      ],[],[]][index]
      assert.deepEqual(await result.locator('article > p').allTextContents(),expected)
      assert.equal(await result.locator('blockquote').count(),expected.length)
     }else{
      const expected=[['Visible Harbour'],['Selected Harbour'],['Visible Harbour','Selected Harbour'],[],[]][index]
      assert.deepEqual(await result.locator('a').allTextContents(),expected)
      if(index===1)assert.match(text,/renewal 2027-02-15/)
     }
     if(index===4)assert.match(text,generated?/detailed usage/:/detailed history/)
     await proof(role+'-'+(generated?'generated':'extractive')+'-question-'+index,page)
     const links=await result.locator('a').evaluateAll(nodes=>nodes.map(n=>({href:n.getAttribute('href'),label:n.textContent})))
     for(const link of links){
      // A middle click opens the real link in a tab on every desktop platform.
      // Modified clicks can leave macOS headless Chromium without a new tab.
      const anchor=page.getByRole('link',{name:link.label,exact:true})
      await checkCitationTab(anchor,async(destination,response)=>{
       const expected=new URL(link.href,fixture.app.origin).href
       assert.equal(destination.url(),expected)
       assert.equal(response.url(),expected)
       if(generated){const source=JSON.parse(await destination.locator('body').innerText());assert.equal(source.source.accountName,link.label.split(': ')[0])}
       else assert.equal(await destination.getByRole('heading',{name:link.label,exact:true,level:1}).count(),1)
      })
     }
    }
   }finally{await context.close()}
  }
 }finally{fixture.setScripted(false)}
}
