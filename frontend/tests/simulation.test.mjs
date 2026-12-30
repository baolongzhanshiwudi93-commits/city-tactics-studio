import { test } from 'node:test'
import assert from 'node:assert/strict'
import { simulateMatch, defaultTactics, calculateXG, mulberry32 } from '../src/domain/simulation.ts'

test('同种子同参数结果完全确定', () => {
  const a = simulateMatch(defaultTactics('曼城'), defaultTactics('对手'), 42)
  const b = simulateMatch(defaultTactics('曼城'), defaultTactics('对手'), 42)
  assert.deepEqual(a, b)
  const c = simulateMatch(defaultTactics('曼城'), defaultTactics('对手'), 43)
  assert.notDeepEqual(a.timeline, c.timeline)
})
test('xG 始终在 0.02-0.65', () => {
  const rng = mulberry32(7)
  for (let channel = 0; channel < 5; channel++)
    for (let i = 0; i < 200; i++) {
      const xg = calculateXG(channel, rng(), defaultTactics('曼城'), defaultTactics('对手'), rng)
      assert.ok(xg >= 0.02 && xg <= 0.65, String(xg))
    }
})
test('事件时间单调、控球率和为100、比分与进球事件一致', () => {
  const r = simulateMatch(defaultTactics('曼城'), defaultTactics('对手'), 20261230)
  let prev = -1
  for (const e of r.timeline) {
    const t = (e.minute - 1) * 60 + e.second
    assert.ok(t > prev); prev = t
    assert.ok(e.description.length > 0)
  }
  assert.equal(r.homePossession + r.awayPossession, 100)
  assert.equal(r.timeline.filter(e => e.isGoal && e.team === 0).length, r.homeScore)
  assert.equal(r.timeline.filter(e => e.isGoal && e.team === 1).length, r.awayScore)
  assert.ok(r.timeline.length > 300)
})

import { geometricXG, monteCarlo, fmToAttribute } from '../src/domain/simulation.ts'

test('几何xG：近距离中路高于远距离边路', () => {
  const close = geometricXG(99, 34, true)
  const far = geometricXG(75, 6, true)
  assert.ok(close > 0.3 && far < 0.08, `${close} ${far}`)
})
test('FM CA映射与中性值', () => {
  assert.equal(fmToAttribute(null), 0.5)
  assert.ok(Math.abs(fmToAttribute(160) - 0.8) < 0.001)
})
test('蒙特卡洛概率和为1', () => {
  const mc = monteCarlo(defaultTactics('曼城'), defaultTactics('对手'), 30, 42)
  assert.ok(Math.abs(mc.homeWin + mc.draw + mc.awayWin - 1) < 0.001)
  assert.ok(mc.topScores.length > 0)
})
// 校准：对称球队200场对照英超区间（进球约2.7、xG约2.7、射门约25、控球50）
test('校准200场在英超合理区间', () => {
  const t = () => ({ ...defaultTactics('X'), invertedFullbacks: false })
  let g = 0, xg = 0, sh = 0, poss = 0, pa = 0
  const N = 200
  for (let i = 0; i < N; i++) {
    const r = simulateMatch(t(), t(), 1000 + i * 7919)
    g += r.homeScore + r.awayScore; xg += r.homeXG + r.awayXG
    sh += r.homeShots + r.awayShots; poss += r.homePossession
    pa += (r.homePassAccuracy + r.awayPassAccuracy) / 2
  }
  assert.ok(g / N > 2.0 && g / N < 3.4, `goals ${g / N}`)
  assert.ok(xg / N > 1.8 && xg / N < 3.4, `xg ${xg / N}`)
  assert.ok(sh / N > 18 && sh / N < 36, `shots ${sh / N}`)
  assert.ok(Math.abs(poss / N - 50) < 4, `poss ${poss / N}`)
  assert.ok(pa / N > 70 && pa / N < 90, `pass ${pa / N}`)
})

import { isKeyEvent, keyEvents, replayTimeline } from '../src/domain/simulation.ts'
test('关键事件与精简回放：远少于全量、含全部进球、约60-120镜头', () => {
  const r = simulateMatch(defaultTactics('曼城'), defaultTactics('对手'), 20261230)
  const keys = keyEvents(r); const replay = replayTimeline(r)
  assert.ok(keys.length < r.timeline.length / 5, `${keys.length}/${r.timeline.length}`)
  assert.ok(keys.every(isKeyEvent))
  assert.equal(keys.filter(e => e.isGoal).length, r.homeScore + r.awayScore)
  assert.ok(replay.length >= keys.length && replay.length <= keys.length * 3)
  assert.ok(replay.length < 160, `replay ${replay.length}`)
  // 保序
  const idx = replay.map(e => r.timeline.indexOf(e))
  assert.deepEqual(idx, [...idx].sort((a, b) => a - b))
})

import { defaultContext, buildHomeTactics, aggregateAttrs, caToAttr, SIX_PHASES } from '../src/domain/matchContext.ts'
test('MatchContext：改属性立即改变引擎输入，切阶段不覆盖属性', () => {
  const ctx = defaultContext()
  const base = defaultTactics('曼城')
  const before = buildHomeTactics(ctx, base)
  ctx.homeSquad.forEach(p => { p.attrs.shoot = 20 })
  const after = buildHomeTactics(ctx, base)
  assert.ok(after.finishing > before.finishing && after.attackRating > before.attackRating)
  const snapshot = JSON.stringify(ctx.homeSquad)
  for (const ph of SIX_PHASES) { ctx.activePhase = ph.key; buildHomeTactics(ctx, base) }
  assert.equal(JSON.stringify(ctx.homeSquad), snapshot)
  // 阶段倾向确实改变战术参数
  ctx.activePhase = 'OOP_LOW'; const low = buildHomeTactics(ctx, base)
  ctx.activePhase = 'TRANSITION_DEFENSE'; const press = buildHomeTactics(ctx, base)
  assert.ok(press.pressingIntensity > low.pressingIntensity)
})
test('MatchContext：同种子同配置两次模拟一致，CA映射', () => {
  const ctx = defaultContext(); ctx.seed = 99
  const input = () => buildHomeTactics(ctx, defaultTactics('曼城'))
  const a = simulateMatch(input(), defaultTactics('对手'), ctx.seed)
  const b = simulateMatch(input(), defaultTactics('对手'), ctx.seed)
  assert.deepEqual(a, b)
  assert.equal(caToAttr(160), 16); assert.equal(caToAttr(null), null)
  assert.ok(aggregateAttrs(ctx.homeSquad).attack > 0)
})
