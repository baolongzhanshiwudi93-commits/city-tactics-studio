import test from 'node:test'
import assert from 'node:assert/strict'
import { ratingTier, ratingLabel, ratingBar, bestRating } from '../src/domain/rating.ts'

test('评分分级边界', () => {
  assert.equal(ratingTier(8.0), 'elite')
  assert.equal(ratingTier(7.5), 'great')
  assert.equal(ratingTier(7.0), 'good')
  assert.equal(ratingTier(6.5), 'ok')
  assert.equal(ratingTier(6.4), 'low')
  assert.equal(ratingLabel(7.2), '稳健发挥')
})

test('评分条钳制在 0–100，手机端不溢出', () => {
  assert.equal(ratingBar(4), 0)
  assert.equal(ratingBar(10), 100)
  assert.equal(ratingBar(12), 100)
  assert.equal(ratingBar(0), 0)
})

test('全场最高分用于 MVP 标记，空名单为 0', () => {
  assert.equal(bestRating([{ rating: 6.1 }, { rating: 7.2 }]), 7.2)
  assert.equal(bestRating([]), 0)
})
