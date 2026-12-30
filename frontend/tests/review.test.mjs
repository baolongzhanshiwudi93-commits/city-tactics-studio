import test from 'node:test'
import assert from 'node:assert/strict'
import { reviewTactics } from '../src/domain/review.ts'

const balanced = [
  { role: '门将', x: 50, y: 92 },
  { role: '左后卫', x: 12, y: 68 }, { role: '左中卫', x: 37, y: 78 },
  { role: '右中卫', x: 63, y: 78 }, { role: '右后卫', x: 88, y: 68 },
  { role: '左后腰', x: 37, y: 58 }, { role: '右后腰', x: 63, y: 58 },
  { role: '左前卫', x: 15, y: 38 }, { role: '前腰', x: 50, y: 36 },
  { role: '右前卫', x: 85, y: 38 }, { role: '中锋', x: 50, y: 18 },
]

test('均衡阵型锐评确定且偏正面', () => {
  const a = reviewTactics(balanced, '4-2-3-1'), b = reviewTactics(balanced, '4-2-3-1')
  assert.deepEqual(a, b)
  assert.ok(a.score >= 65)
  assert.ok(a.strengths.some(s => s.includes('双后腰')))
  assert.ok(a.verdict.length > 5)
})

test('无后腰+窄阵型+前锋孤立被点名', () => {
  const bad = balanced.map(p => ({ ...p, x: 50 + (p.x - 50) / 4 }))
    .map(p => p.role.includes('后腰') ? { ...p, role: '前腰', y: 30 } : p)
    .map(p => p.role === '中锋' ? { ...p, y: 6 } : p)
  const r = reviewTactics(bad)
  assert.ok(r.risks.some(s => s.includes('没有后腰')))
  assert.ok(r.risks.some(s => s.includes('宽度不足')))
  assert.ok(r.score < reviewTactics(balanced).score)
})

test('双边后卫压上与高位防线隐患', () => {
  const risky = balanced.map(p => p.role.includes('边后卫') || p.role.includes('后卫') && p.x !== 37 && p.x !== 63
    ? { ...p, y: 40 } : p)
  const r = reviewTactics(risky)
  assert.ok(r.risks.some(s => s.includes('边后卫同时压过半场')))
})
