import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nextSyncTime, predictionBadge, highlightParts, onboardingSteps } from '../src/domain/ux.ts'
import { reviewTactics } from '../src/domain/review.ts'

test('nextSyncTime returns next :22 Beijing window', () => {
  const at = new Date('2026-12-30T03:00:00Z') // 11:00 Beijing
  assert.equal(nextSyncTime(at).toISOString(), '2026-12-30T03:22:00.000Z')
  const after = new Date('2026-12-30T03:30:00Z') // 11:30 Beijing
  assert.equal(nextSyncTime(after).toISOString(), '2026-12-30T04:22:00.000Z')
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
