import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// 直接提取 strategy.html 中的纯逻辑单测，避免复制一份实现导致漂移。
const html = readFileSync(new URL('../public/strategy.html', import.meta.url), 'utf8')
const start = html.indexOf('/* chip-display-spot:start */')
const end = html.indexOf('/* chip-display-spot:end */')
assert.ok(start >= 0 && end > start, 'chipDisplaySpot markers present')
const chipDisplaySpot = new Function(
  html.slice(start, end) + '\nreturn chipDisplaySpot')()

const CAP_X = 4.5, CAP_Y = 3.2
const offsetRatio = (spot, base) =>
  Math.hypot((spot.x - base.x) / CAP_X, (spot.y - base.y) / CAP_Y)

test('无重叠时显示位置等于真实坐标', () => {
  const base = { x: 50, y: 50 }
  const spot = chipDisplaySpot(base, [{ x: 20, y: 20 }, { x: 80, y: 80 }])
  assert.equal(spot.x, 50)
  assert.equal(spot.y, 50)
  assert.equal(spot.crowded, false)
})

test('完全重叠时偏移不超过棋子半径量级且标 crowded', () => {
  const base = { x: 50, y: 50 }
  const spot = chipDisplaySpot(base, [{ x: 50, y: 50 }])
  assert.ok(offsetRatio(spot, base) <= 1 + 1e-9, `offset ratio ${offsetRatio(spot, base)}`)
  assert.ok(offsetRatio(spot, base) > 0, 'should move a little to distinguish')
  assert.equal(spot.crowded, true)
})

test('严重拥挤（四周都是棋子）也不甩远', () => {
  const base = { x: 50, y: 50 }
  const occupied = []
  for (let dx = -8; dx <= 8; dx += 4)
    for (let dy = -6; dy <= 6; dy += 3)
      occupied.push({ x: base.x + dx, y: base.y + dy })
  const spot = chipDisplaySpot(base, occupied)
  assert.ok(offsetRatio(spot, base) <= 1 + 1e-9)
})

test('拖我方压到对方再移开，对方回原位', () => {
  const opp = { x: 60, y: 40 }
  const pressed = chipDisplaySpot(opp, [{ x: 60, y: 40 }])
  assert.ok(offsetRatio(pressed, opp) <= 1 + 1e-9)
  const released = chipDisplaySpot(opp, [{ x: 30, y: 70 }])
  assert.equal(released.x, opp.x)
  assert.equal(released.y, opp.y)
})

test('连续调整我方位置，对方阵型不散架', () => {
  const opponents = [
    { x: 30, y: 30 }, { x: 50, y: 35 }, { x: 70, y: 30 },
    { x: 40, y: 55 }, { x: 60, y: 55 },
  ]
  for (let step = 0; step <= 20; step++) {
    const mine = { x: 25 + step * 2.5, y: 30 + (step % 5) * 6 }
    const occupied = [mine]
    for (const opp of opponents) {
      const spot = chipDisplaySpot(opp, occupied)
      assert.ok(offsetRatio(spot, opp) <= 1 + 1e-9,
        `step ${step} opp ${opp.x},${opp.y} offset ${offsetRatio(spot, opp)}`)
      occupied.push(spot)
    }
  }
})

test('轻微重叠优先最小位移', () => {
  const base = { x: 50, y: 50 }
  const spot = chipDisplaySpot(base, [{ x: 57, y: 50 }])
  assert.ok(offsetRatio(spot, base) < 0.5, `offset ratio ${offsetRatio(spot, base)}`)
})
