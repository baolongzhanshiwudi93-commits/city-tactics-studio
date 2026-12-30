import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaultContext, validateSubPlan, engineSubPlans, buildHomeTactics, attrsFromCa, syncBoardToContext, BOARD_PHASE_MAP } from '../src/domain/matchContext.ts'
import { simulateMatch, defaultTactics } from '../src/domain/simulation.ts'
import { slots, shapes } from '../src/domain/tactics.ts'

function ctxWithBench() {
  const ctx = defaultContext()
  ctx.homeBench = [{ id: 'bench-1', name: '替补甲', number: 47, role: 'FW', position: 'FW', ca: 170, attrs: attrsFromCa(170, 'FW') }]
  return ctx
}
test('换人计划校验：分钟/首发/替补/重复', () => {
  const ctx = ctxWithBench()
  assert.equal(validateSubPlan(ctx, { id: 'a', minute: 60, outId: ctx.homeSquad[10].id, inId: 'bench-1' }), null)
  assert.ok(validateSubPlan(ctx, { id: 'a', minute: 0, outId: ctx.homeSquad[10].id, inId: 'bench-1' }))
  assert.ok(validateSubPlan(ctx, { id: 'a', minute: 60, outId: 'bench-1', inId: 'bench-1' }))
  ctx.subPlans.push({ id: 'a', minute: 60, outId: ctx.homeSquad[10].id, inId: 'bench-1' })
  assert.ok(validateSubPlan(ctx, { id: 'b', minute: 70, outId: ctx.homeSquad[9].id, inId: 'bench-1' }))
})
test('引擎到分钟自动换人且确定性、时间单调', () => {
  const ctx = ctxWithBench()
  ctx.subPlans.push({ id: 'a', minute: 60, outId: ctx.homeSquad[10].id, inId: 'bench-1' })
  const home = buildHomeTactics(ctx, defaultTactics('曼城'))
  assert.equal(home.substitutions.length, 1)
  assert.equal(engineSubPlans(ctx)[0].inName, '替补甲')
  const r1 = simulateMatch(home, defaultTactics('对手'), 42)
  const r2 = simulateMatch(buildHomeTactics(ctx, defaultTactics('曼城')), defaultTactics('对手'), 42)
  assert.deepEqual(r1, r2)
  const subs = r1.timeline.filter(e => e.action === 'SUB')
  assert.equal(subs.length, 1)
  assert.equal(subs[0].minute, 60)
  assert.match(subs[0].description, /替补甲 上/)
  let prev = -1
  for (const e of r1.timeline) { const t = (e.minute - 1) * 60 + e.second; assert.ok(t > prev); prev = t }
})
test('无换人计划时引擎无 SUB 事件（校准不受影响）', () => {
  const r = simulateMatch(defaultTactics('曼城'), defaultTactics('对手'), 7)
  assert.equal(r.timeline.filter(e => e.action === 'SUB').length, 0)
})
test('阵型站位竖版：11 点、门将 y 最大、坐标在界内', () => {
  for (const shape of shapes) {
    const pts = slots(shape)
    assert.equal(pts.length, 11, shape)
    assert.ok(pts.every(p => p.x >= 0 && p.x <= 100 && p.y >= 0 && p.y <= 100), shape)
    assert.equal(Math.max(...pts.map(p => p.y)), pts[0].y, shape)
  }
})

import { PRESET_TEMPLATES, SIX_PHASES, applyPresetToContext, effectiveParams, enginePhaseTactics, phasePosition } from '../src/domain/matchContext.ts'

test('预设模板：六阶段站位+参数写入，不覆盖球员属性', () => {
  const ctx = defaultContext()
  ctx.homeSquad[10].attrs.shoot = 19
  const attrsBefore = JSON.stringify(ctx.homeSquad.map(p => p.attrs))
  assert.equal(PRESET_TEMPLATES.length, 4)
  assert.ok(applyPresetToContext(ctx, 'press'))
  assert.equal(ctx.appliedPreset, 'press')
  for (const { key } of SIX_PHASES) {
    assert.equal(Object.keys(ctx.sixPhaseTactics[key].positions).length, 11, key)
    assert.ok(ctx.sixPhaseTactics[key].params.pressing >= 0 && ctx.sixPhaseTactics[key].params.pressing <= 1)
  }
  assert.ok(ctx.sixPhaseTactics.TRANSITION_DEFENSE.params.pressing > ctx.sixPhaseTactics.OOP_LOW.params.pressing)
  assert.equal(JSON.stringify(ctx.homeSquad.map(p => p.attrs)), attrsBefore)
  assert.equal(applyPresetToContext(ctx, 'nope'), false)
})
test('阶段站位：默认形变防守回收/进攻压上，自定义优先', () => {
  const ctx = defaultContext()
  const st = ctx.homeSquad[10]
  const def = phasePosition(ctx, 'OOP_LOW', st, 10)
  const att = phasePosition(ctx, 'FINAL_THIRD', st, 10)
  assert.ok(def.y > att.y, '防守站位更靠自家球门')
  ctx.sixPhaseTactics.OOP_LOW.positions[st.id] = { x: 20, y: 30 }
  assert.deepEqual(phasePosition(ctx, 'OOP_LOW', st, 10), { x: 20, y: 30 })
})
test('引擎阶段输入：坐标转换与全局参数共用', () => {
  const ctx = defaultContext()
  ctx.sixPhaseTactics.FINAL_THIRD.positions[ctx.homeSquad[10].id] = { x: 50, y: 10 }
  const phases = enginePhaseTactics(ctx, defaultTactics('曼城'))
  assert.equal(Object.keys(phases).length, 6)
  assert.ok(Math.abs(phases.FINAL_THIRD.positions[10].x - 94.5) < 0.01)
  assert.ok(Math.abs(phases.FINAL_THIRD.positions[10].y - 34) < 0.01)
  ctx.paramMode = 'global'
  ctx.globalParams.pressing = 0.33
  for (const { key } of SIX_PHASES) assert.equal(effectiveParams(ctx, key).pressing, 0.33)
})
test('引擎接入六阶段站位：设计站位改变走位且确定性', () => {
  const ctx = defaultContext()
  applyPresetToContext(ctx, 'lowblock')
  const home = buildHomeTactics(ctx, defaultTactics('曼城'))
  assert.ok(home.phaseTactics.OOP_LOW.positions.length === 11)
  const r1 = simulateMatch(home, defaultTactics('对手'), 99)
  const r2 = simulateMatch(buildHomeTactics(ctx, defaultTactics('曼城')), defaultTactics('对手'), 99)
  assert.deepEqual(r1, r2)
  // 低位防反：防守阶段主队平均站位明显回收（x 更小）vs 高位压迫
  const ctx2 = defaultContext(); applyPresetToContext(ctx2, 'press')
  const avgHomeX = r => {
    const evs = r.timeline.filter(e => e.defPhase === 'OOP_LOW')
    const xs = evs.flatMap(e => e.agents.filter(a => a.team === 0).map(a => a.x))
    return xs.reduce((a, b) => a + b, 0) / xs.length
  }
  const rPress = simulateMatch(buildHomeTactics(ctx2, defaultTactics('曼城')), defaultTactics('对手'), 99)
  assert.ok(avgHomeX(r1) < avgHomeX(rPress), `low ${avgHomeX(r1)} press ${avgHomeX(rPress)}`)
})

import { encodeShare, decodeShare, applyShare, parseShareHash, shareHash } from '../src/domain/share.ts'
import { liveState, ballTrail, verticalPos, replayTimeline } from '../src/domain/simulation.ts'

test('分享链接：阵容/六阶段/换人/种子压缩往返还原', async () => {
  const ctx = ctxWithBench()
  ctx.seed = 777; ctx.awayName = '热刺'; ctx.homeFormation = '4-3-3'
  ctx.homeSquad[10].name = '哈兰德'; ctx.homeSquad[10].photo = 'blob:should-not-share'
  ctx.subPlans.push({ id: 'a', minute: 65, outId: ctx.homeSquad[10].id, inId: 'bench-1' })
  ctx.sixPhaseTactics.OOP_LOW.params.pressing = 0.31
  const encoded = await encodeShare(ctx)
  assert.ok(encoded.length < JSON.stringify(ctx).length, 'gzip 应压缩')
  assert.equal(parseShareHash(shareHash(encoded)), encoded)
  const payload = await decodeShare(encoded)
  assert.equal(payload.seed, 777); assert.equal(payload.awayName, '热刺')
  assert.equal(payload.homeSquad[10].photo, undefined)
  const restored = defaultContext(); applyShare(restored, payload)
  assert.equal(restored.homeFormation, '4-3-3')
  assert.equal(restored.subPlans[0].minute, 65)
  assert.equal(restored.sixPhaseTactics.OOP_LOW.params.pressing, 0.31)
  assert.equal(await decodeShare('g.!!!bad'), null)
})
test('分支模拟：从当前分钟续跑继承比分且确定性', () => {
  const resume = { fromMinute: 60, score: [2, 1], xg: [1.8, 0.9], shots: [10, 6] }
  const r1 = simulateMatch(defaultTactics('曼城'), defaultTactics('对手'), 99, resume)
  const r2 = simulateMatch(defaultTactics('曼城'), defaultTactics('对手'), 99, resume)
  assert.deepEqual(r1, r2)
  assert.ok(r1.timeline.every(e => e.minute >= 60))
  assert.ok(r1.homeScore >= 2 && r1.awayScore >= 1)
  assert.ok(r1.homeXG >= 1.8 && r1.homeShots >= 10)
})
test('回放实时状态/球路轨迹/竖版坐标', () => {
  const r = simulateMatch(defaultTactics('曼城'), defaultTactics('对手'), 5)
  const replay = replayTimeline(r)
  const end = liveState(replay, replay.length - 1)
  assert.deepEqual(end.score, [r.homeScore, r.awayScore])
  const goalIdx = replay.findIndex(e => e.isGoal)
  if (goalIdx >= 0) assert.ok(ballTrail(replay, goalIdx).length >= 2)
  assert.deepEqual(verticalPos(105, 34), { left: 50, top: 0 })
  assert.deepEqual(verticalPos(0, 0), { left: 0, top: 100 })
})

test('预测 board 同步 MatchContext：阵容/六阶段/预设宽度/图层同源且保留自定义属性', () => {
  const ctx = defaultContext()
  ctx.homeSquad[0] = { ...ctx.homeSquad[0], id: 'city-1', attrs: { pace: 19, pass: 18, shoot: 17, defend: 16, stamina: 15, form: 14 } }
  const board = { formation: '4-3-3', phase: 'press',
    xi: [{ player: { id: 1, position: 'FW' }, number: 9, role: 'ST' }],
    bench: [{ player: { id: 2, position: 'MF' }, number: 8, role: 'CM' }],
    positions: { press: { 1: { x: 50, y: 20 } }, build: { 1: { x: 50, y: 60 } } },
    layers: { lanes: true, routes: false, block: true },
    motion: { follow: true, strength: 65, opponent: true },
    settings: { press: { width: 55, preset: 'press' } }, ball: { x: 50, y: 30 } }
  syncBoardToContext(ctx, board, id => ({ name: id === 1 ? '哈兰德' : '替补', photo: 'x.jpg', ca: 180 }))
  assert.equal(ctx.homeFormation, '4-3-3')
  assert.equal(ctx.activePhase, BOARD_PHASE_MAP.press)
  assert.equal(ctx.homeSquad[0].name, '哈兰德')
  assert.equal(ctx.homeSquad[0].attrs.pace, 19) // 自定义属性不覆盖
  assert.deepEqual(ctx.sixPhaseTactics.TRANSITION_DEFENSE.positions['city-1'], { x: 50, y: 20 })
  assert.equal(ctx.sixPhaseTactics.TRANSITION_DEFENSE.params.width, 0.55)
  assert.equal(ctx.boardUi.layers.lanes, true)
  assert.equal(ctx.boardUi.motion.opponent, true)
})
