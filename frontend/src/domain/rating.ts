// 本站评分分级：颜色只表达分数段，不改变评分本身。
export type RatingTier = 'elite' | 'great' | 'good' | 'ok' | 'low'
export function ratingTier(rating: number): RatingTier {
  if (rating >= 8) return 'elite'
  if (rating >= 7.5) return 'great'
  if (rating >= 7) return 'good'
  if (rating >= 6.5) return 'ok'
  return 'low'
}
export function ratingLabel(rating: number): string {
  return { elite: '全场最佳级', great: '表现出色', good: '稳健发挥', ok: '中规中矩', low: '状态低迷' }[ratingTier(rating)]
}
// 评分条宽度：4.0–10.0 映射到 0–100%，越界钳制，避免手机端溢出。
export function ratingBar(rating: number): number {
  return Math.min(100, Math.max(0, ((rating - 4) / 6) * 100))
}
export function bestRating(players: { rating: number }[]): number {
  return players.reduce((best, p) => Math.max(best, p.rating), 0)
}
