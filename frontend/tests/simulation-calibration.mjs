// 独立诊断：node --experimental-strip-types tests/simulation-calibration.mjs 1000 [工作台 JSON]
import { readFileSync } from 'node:fs'
import { defaultTactics, simulateMatch } from '../src/domain/simulation.ts'
import { defaultContext, buildHomeTactics, SIX_PHASES, applyPresetToContext, PRESET_TEMPLATES } from '../src/domain/matchContext.ts'
import { slots } from '../src/domain/tactics.ts'

const count = Number(process.argv[2] ?? 1000)
const ctx = process.argv[3] ? JSON.parse(readFileSync(process.argv[3], 'utf8')) : defaultContext()
const workbench = buildHomeTactics(ctx, defaultTactics('曼城'))
const positions = slots(ctx.awayFormation).map(p => ({ role:p.role, x:(100-p.y)*1.05, y:p.x*.68 }))
const team = (rating) => ({
  ...defaultTactics('X'), attackRating:rating, defenseRating:rating, finishing:rating, keeperRating:rating,
  phaseTactics:Object.fromEntries(SIX_PHASES.map(({key}) => [key,{positions,pressing:.7,tempo:.6,width:.7,lineHeight:.5}]))
})
const cases = [
  ['base', defaultTactics('X'), defaultTactics('Y')],
  ['equal', team(.75), team(.75)],
  ['strong', team(.85), team(.55)],
  ['weak', team(.55), team(.85)],
  ['six-phase', workbench, team(.75)],
  ...PRESET_TEMPLATES.map(({id})=>{
    const state=defaultContext()
    applyPresetToContext(state,id)
    const t=buildHomeTactics(state,defaultTactics('曼城'))
    return [id,t,t]
  })
]
for (const [name, a, b] of cases) {
  const stats = {homeScore:0,awayScore:0,homeXG:0,awayXG:0,homeShots:0,awayShots:0,homePossession:0}
  let extreme = 0, max = 0
  for (let i=0;i<count;i++) {
    const match = simulateMatch(a,b,(20261230+i*7919)>>>0,undefined,false)
    for (const k in stats) stats[k]+=match[k]
    max = Math.max(max,match.homeScore,match.awayScore)
    if (Math.max(match.homeScore,match.awayScore)>=8) extreme++
  }
  for (const k in stats) stats[k]=+(stats[k]/count).toFixed(3)
  console.log(name,JSON.stringify({...stats,extreme,max}))
}
