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
