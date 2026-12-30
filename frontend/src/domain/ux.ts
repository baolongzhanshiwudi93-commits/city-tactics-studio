// UX 纯逻辑：下次同步推算、预测徽标、搜索高亮。无 AI、结果确定。
export function nextSyncTime(now = new Date()): Date {
  // 云端每小时 :22 检查（北京时间），返回下一个窗口时刻。
  const bj = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }))
  const next = new Date(bj)
  next.setMinutes(22, 0, 0)
  if (next <= bj) next.setHours(next.getHours() + 1)
  return new Date(now.getTime() + (next.getTime() - bj.getTime()))
}
export function beijingTime(d: Date): string {
  return d.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}
export type PredictionBadge = { label: string; tone: 'official' | 'media' | 'site' | 'mine' }
export function predictionBadge(opts: { reference: boolean; press?: string | null; official?: boolean }): PredictionBadge {
  if (!opts.reference) return { label: '我的预测 · 非官方', tone: 'mine' }
  if (opts.official) return { label: '正式首发已公布', tone: 'official' }
  if (opts.press) return { label: `媒体预测 · ${opts.press} · 非官方`, tone: 'media' }
  return { label: '本站推算 · 非官方', tone: 'site' }
}
export function highlightParts(text: string, query: string): { text: string; hit: boolean }[] {
  const q = query.trim().toLowerCase()
  if (!q) return [{ text, hit: false }]
  const lower = text.toLowerCase(), parts: { text: string; hit: boolean }[] = []
  let i = 0
  while (i < text.length) {
    const at = lower.indexOf(q, i)
    if (at < 0) { parts.push({ text: text.slice(i), hit: false }); break }
    if (at > i) parts.push({ text: text.slice(i, at), hit: false })
    parts.push({ text: text.slice(at, at + q.length), hit: true })
    i = at + q.length
  }
  return parts
}
export const ONBOARDING_KEY = 'city-onboarding-v1'
export const onboardingSteps = [
  { title: '赛前预测', body: '首页对比媒体预测、本站推算与你的预测，徽标会标明来源，预测均为非官方。' },
  { title: '拖动推演', body: '在球场上拖动球员站位，战术锐评会按规则即时更新；复制到我的预测后可自由换人。' },
  { title: '自由推演与六阶段', body: '自由推演可编辑对手，六阶段战术按出球、控球、进攻三区等阶段布置，高级板内有完整新手引导。' },
  { title: '赛后回顾', body: '近期回顾看进球回放、媒体评论与球员赛后数据；数据由云端每小时自动同步。' },
]
