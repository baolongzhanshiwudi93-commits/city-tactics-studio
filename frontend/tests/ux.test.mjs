import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nextSyncTime, predictionBadge, highlightParts, onboardingSteps, asyncState, seasonLabel, predictionCompleteness, archiveLoans } from '../src/domain/ux.ts'
import { reviewTactics } from '../src/domain/review.ts'

test('nextSyncTime returns next 15-minute Beijing checkpoint', () => {
  const at = new Date('2026-12-30T03:00:00Z') // 11:00 Beijing
  assert.equal(nextSyncTime(at).toISOString(), '2026-12-30T03:07:00.000Z')
  const after = new Date('2026-12-30T03:30:00Z') // 11:30 Beijing
  assert.equal(nextSyncTime(after).toISOString(), '2026-12-30T03:37:00.000Z')
  const late = new Date('2026-12-30T03:55:00Z') // 11:55 Beijing
  assert.equal(nextSyncTime(late).toISOString(), '2026-12-30T04:07:00.000Z')
})
test('asyncState five-state priority', () => {
  assert.equal(asyncState({ loading: true }), 'loading')
  assert.equal(asyncState({}), 'success')
  assert.equal(asyncState({ empty: true }), 'empty')
  assert.equal(asyncState({ error: new Error('x'), loading: true }), 'error')
  assert.equal(asyncState({ stale: true }), 'stale')
  assert.equal(asyncState({ empty: true, stale: true }), 'empty')
})
test('seasonLabel derives season from kickoff', () => {
  assert.match(seasonLabel('2026-12-30T04:15:00+08:00'), /2026-27/)
  assert.match(seasonLabel('2023-06-11T03:00:00+08:00'), /2022-23/)
  assert.equal(seasonLabel('bad'), '')
})
test('predictionCompleteness states unknowns honestly', () => {
  const lines = predictionCompleteness({ xiCount: 11, benchCount: 9, officialPublished: false, pressCount: 0 })
  assert.match(lines[0], /11\/11/)
  assert.match(lines[1], /伤停完整性未知/)
  assert.match(lines[2], /尚未公布/)
  assert.match(lines[3], /尚未收录/)
  const done = predictionCompleteness({ xiCount: 11, benchCount: 9, officialPublished: true, pressCount: 2 })
  assert.match(done[2], /已公布/)
})
test('archiveLoans excludes returned players', () => {
  const archive = [
    { english: 'Jack Grealish', loan: '埃弗顿' },
    { english: 'Returned Player', loan: '某队' },
    { english: 'Erling Haaland', loan: '' },
  ]
  assert.deepEqual(archiveLoans(archive, ['returned player', 'Erling Haaland']).map(p => p.english),
    ['Jack Grealish'])
})
test('predictionBadge distinguishes official/media/site/mine', () => {
  assert.equal(predictionBadge({reference:false}).tone, 'mine')
  assert.equal(predictionBadge({reference:true, press:'Sports Mole'}).tone, 'media')
  assert.equal(predictionBadge({reference:true}).tone, 'site')
  assert.equal(predictionBadge({reference:true, official:true}).tone, 'official')
  assert.match(predictionBadge({reference:true}).label, /非官方/)
})
test('highlightParts marks query hits', () => {
  assert.deepEqual(highlightParts('哈兰德 Haaland', 'haa'), [
    {text:'哈兰德 ',hit:false},{text:'Haa',hit:true},{text:'land',hit:false}])
  assert.deepEqual(highlightParts('哈兰德',''), [{text:'哈兰德',hit:false}])
})
test('onboarding has 4 steps', () => { assert.equal(onboardingSteps.length, 4) })
test('review dimensions sum to score before clamp', () => {
  const players = [
    {role:'门将',x:50,y:92},
    ...[15,38,62,85].map(x=>({role:'后卫',x,y:72})),
    {role:'后腰',x:40,y:58},{role:'后腰',x:60,y:58},
    {role:'边锋',x:12,y:30},{role:'前腰',x:50,y:35},{role:'边锋',x:88,y:30},
    {role:'中锋',x:50,y:15},
  ]
  const r = reviewTactics(players, '4-2-3-1')
  const sum = r.dimensions.reduce((a,d)=>a+d.delta,0)
  assert.equal(Math.max(5,Math.min(98,sum)), r.score)
  assert.ok(r.dimensions.length > 3)
})
