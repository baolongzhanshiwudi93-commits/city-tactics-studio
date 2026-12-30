// 使用独立浏览器上下文和本地预览；触摸事件由 Chromium 模拟，不等同于真机。
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const assert=require('node:assert/strict')
const url=new URL('/workbench',process.env.STUDIO_URL||'http://127.0.0.1:5173').href,key='city-match-context-v1'
const root=__dirname+'/../../.local/audit/'
require('node:fs').mkdirSync(root,{recursive:true})
async function exercise(browser,width,height){
 const mobile=width<500
 const p=await browser.newPage({viewport:{width,height},isMobile:mobile,hasTouch:mobile,permissions:['clipboard-read','clipboard-write']})
 p.setDefaultTimeout(5000)
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 p.on('console',m=>{if(['error','warning'].includes(m.type()))console.log(width,m.text().slice(0,160))})
 await p.addInitScript(()=>localStorage.setItem('city-onboarding-v1','1'))
 await p.goto(url)
 const click=name=>p.getByRole('button',{name,exact:true}).first().click()
 const load=()=>p.evaluate(k=>JSON.parse(localStorage.getItem(k)),key)
 const pitch=p.locator('.ground .pitch')
 await pitch.waitFor({timeout:18000})
 await p.waitForTimeout(400)
 const box=await pitch.boundingBox()
 console.log(width,box,await p.evaluate(()=>[document.documentElement.scrollWidth,document.documentElement.scrollHeight]))
 await p.screenshot({path:root+`after-${width}.png`})
 assert.ok(box.y+box.height<height)
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.documentElement.scrollHeight<=innerHeight))
 const cdp=await p.context().newCDPSession(p)
 async function drag(a,b){
   const send=(type,x,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y}]})
   if(mobile){
     await send('touchStart',...a)
     await send('touchMove',...b)
     await send('touchEnd')
   }else{
     await p.mouse.move(...a);await p.mouse.down();await p.mouse.move(...b,{steps:8});await p.mouse.up()
   }
   await p.waitForTimeout(150)
 }
 const at=(x,y)=>[box.x+x*box.width/100,box.y+y*box.height/100]
 const first=await load()
 const marker=await p.locator('.pitch-player').first().boundingBox()
 await drag([marker.x+marker.width/2,marker.y+marker.height/2],at(45,85))
 assert.notDeepEqual((await load()).sixPhaseTactics,first.sixPhaseTactics)
 await click('撤销')
 assert.deepEqual((await load()).sixPhaseTactics,first.sixPhaseTactics)
 await click('曲线传球');await drag(at(18,68),at(68,25))
 const curved=await load()
 assert.equal(curved.drawings[0].points.length,3)
 const pixels=await p.locator('canvas.lines').evaluate(c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(v=>v))
 assert.ok(pixels)
 await click('撤销');assert.equal((await load()).drawings.length,0)
 await click('重做');assert.equal((await load()).drawings.length,1)
 await click('选择图形')
 const control=(await load()).drawings[0].points[1]
 await drag(at(control.x,control.y),at(58,51))
 assert.notDeepEqual((await load()).drawings[0].points[1],control)
 await click('撤销')
 assert.deepEqual((await load()).drawings[0].points[1],control)
 await click('高亮区域');await drag(at(14,21),at(64,46))
 await click('文字')
 await p.getByLabel('标注文字').fill('高位压迫')
 await p.getByLabel('标注文字').press('Tab')
 if(mobile)await click('收起面板')
 if(mobile)await p.touchscreen.tap(...at(37,23))
 else await p.mouse.click(...at(37,23))
 const doc=await load()
 assert.equal(doc.drawings[2].text,'高位压迫')
 await p.screenshot({path:root+`ink-${width}.png`})
 await p.setViewportSize({width:height,height:width})
 await p.waitForTimeout(180)
 assert.deepEqual((await load()).drawings,doc.drawings)
 await p.setViewportSize({width,height})
 await p.reload();await pitch.waitFor()
 assert.deepEqual((await load()).drawings,doc.drawings)
 await click('出球');assert.equal(await p.locator('.ground .pitch-player').count(),11)
 await click('分享')
 await p.getByText('分享链接已复制').waitFor()
 const link=await p.evaluate(()=>navigator.clipboard.readText())
 const old=await load()
 await p.goto(link);await p.getByText('预览 · 返回草稿').waitFor()
 await click('反击');assert.deepEqual(await load(),old)
 await click('预览 · 返回草稿');await pitch.waitFor()
 if(width===1440){
   await click('控球')
   for(const ext of ['SVG','PNG','JSON']){
     await click('导入和导出')
     const dl=p.waitForEvent('download')
     await click('导出 '+ext)
     await (await dl).saveAs(root+'sample.'+ext.toLowerCase())
   }
   await click('模拟');await click('开始模拟')
   await p.locator('.agent').first().waitFor()
   assert.equal(await p.locator('.agent').count(),22)
 }
 assert.deepEqual(errors,[])
 console.log(width,'passed')
 await p.close()
}
;(async()=>{
 const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'msedge'})
 try{
   for(const [w,h] of [[1440,900],[390,844],[1366,768],[375,812]]){
     try{await exercise(browser,w,h)}catch(e){console.error(w,e);process.exitCode=1}
   }
 }finally{await browser.close()}
})()
