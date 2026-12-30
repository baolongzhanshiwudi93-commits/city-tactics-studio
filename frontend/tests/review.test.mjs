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

test('ESPN角色码4-2-3-1双后腰(LM/RM)不误判没有后腰', () => {
  const espn = [
    { role: 'G', x: 50, y: 92 },
    { role: 'LB', x: 12, y: 77 }, { role: 'CD-L', x: 37, y: 77 },
    { role: 'CD-R', x: 63, y: 77 }, { role: 'RB', x: 88, y: 77 },
    { role: 'LM', x: 37, y: 57 }, { role: 'RM', x: 63, y: 57 },
    { role: 'AM-L', x: 24, y: 37 }, { role: 'AM', x: 50, y: 37 }, { role: 'AM-R', x: 76, y: 37 },
    { role: 'F', x: 50, y: 17 },
  ]
  const r = reviewTactics(espn, '4-2-3-1')
  assert.ok(r.strengths.some(s => s.includes('双后腰')))
  assert.ok(!r.risks.some(s => s.includes('没有后腰')))
  assert.equal(r.dimensions.find(d => d.name === '后腰保护')?.delta, 6)
})

test('4-3-3单后腰与4-4-2无专职后腰判定', () => {
  const single = balanced.map(p => p.role.includes('后腰') ? { ...p, role: 'DM', x: 50 } : p)
    .filter((p, i, a) => !(p.role === 'DM' && a.findIndex(q => q.role === 'DM') !== i))
  const r1 = reviewTactics(single, '4-3-3')
  assert.equal(r1.dimensions.find(d => d.name === '后腰保护')?.delta, -4)
  const flat = [
    { role: 'G', x: 50, y: 92 },
    { role: 'LB', x: 12, y: 77 }, { role: 'CD-L', x: 37, y: 77 },
    { role: 'CD-R', x: 63, y: 77 }, { role: 'RB', x: 88, y: 77 },
    { role: 'LM', x: 12, y: 47 }, { role: 'CM', x: 37, y: 47 },
    { role: 'CM', x: 63, y: 47 }, { role: 'RM', x: 88, y: 47 },
    { role: 'F', x: 37, y: 17 }, { role: 'F', x: 63, y: 17 },
  ]
  const r2 = reviewTactics(flat, '4-4-2')
  assert.ok(r2.risks.some(s => s.includes('没有后腰')))
  assert.equal(r2.dimensions.find(d => d.name === '后腰保护')?.delta, -9)
})
