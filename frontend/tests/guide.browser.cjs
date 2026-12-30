// 在独立浏览器中验证首次引导、手动重看、联系方式和原图下载。
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const root=__dirname+'/../../.local/audit/'
fs.mkdirSync(root,{recursive:true})
const url=process.env.STUDIO_URL||'http://127.0.0.1:5173'
async function check(browser,width,height){
  const mobile=width<500
  const p=await browser.newPage({viewport:{width,height},isMobile:mobile,hasTouch:mobile,permissions:['clipboard-read','clipboard-write']})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  const click=name=>p.getByRole('button',{name,exact:true}).click()
  const draft=()=>p.evaluate(()=>localStorage.getItem('city-match-context-v1'))
  const tour=p.locator('dialog.tour[open]')
  await p.goto(url+'/workbench')
  await tour.waitFor({timeout:15000})
  const before=await draft()
  for(let i=1;i<=9;i++){
    await tour.getByText(`${i} / 9`,{exact:true}).waitFor()
    const box=await tour.locator('section').boundingBox()
    const spot=await tour.locator('.spot').boundingBox()
    assert.ok(spot.width>0&&spot.height>0,`${width} step ${i} missing highlight`)
    assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=width&&box.y+box.height<=height)
    assert.ok(box.x+box.width<=spot.x||spot.x+spot.width<=box.x||box.y+box.height<=spot.y||spot.y+spot.height<=box.y)
    if(i===3||i===8)await p.screenshot({path:root+`tour-${width}-${i}.png`})
    await click(i===9?'完成导览':'下一步')
  }
  assert.equal(await draft(),before)
  await p.reload()
  await p.locator('.workspace .pitch').waitFor()
  assert.equal(await tour.count(),0)
  await click('使用说明');await click('下一步');await click('上一步');await click('跳过')
  await click('演示整套方案');await click('使用说明')
  await tour.getByText('全套演示与自定义动画').waitFor()
  await p.keyboard.press('Escape')
  await click('模拟');await click('使用说明')
  await tour.getByText('模拟一场比赛').waitFor()
  await click('关闭导览')
  await p.goto(url+'/classics')
  await click('跳过引导')
  await click('联系与打赏')
  const support=p.locator('.support')
  await support.locator('img').evaluate(img=>img.decode())
  await p.screenshot({path:root+`contact-${width}.png`})
  for(const [name,value] of [['QQ','3286672533'],['邮箱','baolongzhanshiwudi93@gmail.com']]){
    await click('复制'+name)
    await support.getByText(name+'已复制').waitFor()
    assert.equal(await p.evaluate(()=>navigator.clipboard.readText()),value)
  }
  const download=p.waitForEvent('download')
  await support.getByText('保存收款码').click()
  assert.ok(fs.readFileSync(await (await download).path()).equals(fs.readFileSync(__dirname+'/../src/assets/alipay.jpg')))
  await click('关闭联系方式')
  assert.ok(await p.locator('.app-header').evaluate(el=>el.scrollWidth<=el.clientWidth))
  assert.deepEqual(errors,[])
  await p.close()
  console.log(width,'passed')
}
;(async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'msedge'})
  try{for(const [w,h] of [[390,844],[1440,900],[375,812],[1366,768]])await check(browser,w,h)}
  finally{await browser.close()}
})()
