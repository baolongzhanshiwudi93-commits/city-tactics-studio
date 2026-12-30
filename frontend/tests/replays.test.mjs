import test from 'node:test'
import assert from 'node:assert/strict'
import { matchPick, noGoalText } from '../src/domain/replayPick.ts'

const base = { id: 1, external_id: '401879192', city_score: 0, opponent_score: 0, events: [] }

test('0-0 无进球比赛点击卡片可选中：goal 为空、clip 落到有球站位', () => {
  const sel = matchPick(base)
  assert.equal(sel.goal, undefined)
  assert.equal(sel.clip, 'in')
  assert.equal(noGoalText(base), '本场无进球')
})

test('有进球比赛选中第一个进球且 clip=0', () => {
  const goal = { id: 9, type: 'goal', scoringPlay: true, minute: "23'" }
  const sel = matchPick({ ...base, city_score: 1, events: [goal] })
  assert.equal(sel.goal, goal)
  assert.equal(sel.clip, 0)
})

test('有比分但无进球详情时文案区分', () => {
  assert.equal(noGoalText({ ...base, city_score: 2 }), '暂无进球详情')
  assert.equal(matchPick({ ...base, city_score: 2 }).clip, 'in')
})
