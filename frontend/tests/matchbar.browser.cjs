// 赛前预测两种模式：比赛信息与右侧操作不能占用同一区域。
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const assert=require('node:assert/strict')
const root=__dirname+'/../../.local/audit/'
require('node:fs').mkdirSync(root,{recursive:true})
;(async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'msedge'})
  try{
    const page=await browser.newPage()
    await page.addInitScript(()=>localStorage.setItem('city-onboarding-v1','1'))
    await page.goto(process.env.STUDIO_URL||'http://127.0.0.1:5173')
    await page.locator('.matchbar .fixture').waitFor({timeout:10000})
    for(const [width,height] of [[1193,1077],[1440,900],[1024,768],[768,1024],[390,844],[375,812],[320,640]]){
      await page.setViewportSize({width,height})
      for(const name of ['网上预测','我的预测']){
        await page.getByRole('button',{name,exact:true}).first().click()
        const actions=page.locator('.matchbar .match-actions')
        const fixture=await page.locator('.fixture').boundingBox()
        const a=await actions.boundingBox()
        assert.ok(fixture.x+fixture.width<=a.x || a.y+a.height<=fixture.y,`${width}: ${name} overlap`)
        assert.ok(a.x+a.width<=width,`${width}: actions overflow`)
        assert.ok(await page.locator('.help-btn').evaluate(el=>el.offsetHeight<=el.parentElement.offsetHeight))
        if(name==='我的预测'){
          const save=actions.getByRole('button',{name:'保存'})
          if(width===1193||width===375)await page.screenshot({path:root+`matchbar-${width}.png`,clip:{x:0,y:0,width,height:210}})
          await save.click()
          await page.getByRole('button',{name:'关闭战术库'}).click()
        }
      }
      console.log(width,'passed')
    }
  }finally{await browser.close()}
})()
