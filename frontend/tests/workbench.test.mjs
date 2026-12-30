import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaultContext, validateSubPlan, engineSubPlans, buildHomeTactics, attrsFromCa } from '../src/domain/matchContext.ts'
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
