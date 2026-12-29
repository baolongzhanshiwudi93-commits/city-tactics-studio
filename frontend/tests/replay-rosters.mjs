// 在独立浏览器中逐球比对首发、替补、红牌和回放演员，不写入用户的存档。
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright')
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'msedge',
  proxy:process.env.STUDIO_PROXY?{server:process.env.STUDIO_PROXY}:undefined})
try {
  const p=await browser.newPage()
  await p.goto(new URL('/replays',process.env.STUDIO_URL||'http://127.0.0.1:5173/').href)
  await p.frameLocator('iframe').locator('#replayPlay').waitFor()
  const {bad,count,games}=await p.frames()[1].evaluate(()=>{
    const bad=[]
    let count=0
    const recent=PRESETS.filter(m=>m.id.startsWith('espn-')&&!m.predicted)
    for(const m of [...recent,...PRESETS.filter(m=>m.category==='classic')]){
      const fail=(index,why)=>bad.push(`${m.id} #${index+1}: ${why}`)
      if(m.players.length!==11||m.opponents.length!==11)fail(0,'首发人数异常')
      for(const [idx,g] of m.goals.entries()){
        count++
        const teams={city:new Set(m.players.map(p=>p.name)),opp:new Set(m.opponents.map(p=>p.name))}
        for(const [from,team,off,on] of m.changes||[]){
          if(idx+1<from)continue
          if(!teams[team].delete(off))fail(idx,`下场时不在场：${off}`)
          if(on){
            if(!BENCHES[m.id][team].some(p=>p.name===on))fail(idx,`不在替补名单：${on}`)
            teams[team].add(on)
          }
        }
        const replay=buildReplay(m,g,new Set([...teams.city,...teams.opp]))
        if(!replay.steps.length)fail(idx,'无动画帧')
        for(const ghost of replay.ghosts)fail(idx,`场外人物：${ghost.name}`)
      }
    }
    return {bad,count,games:recent.length}
  })
  console.log({games,count,bad})
  assert.ok(games>0&&count>0)
  assert.deepEqual(bad,[])
}finally{await browser.close()}
