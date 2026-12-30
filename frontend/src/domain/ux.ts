// UX 纯逻辑：下次同步推算、预测徽标、搜索高亮。无 AI、结果确定。
export function nextSyncTime(now = new Date()): Date {
  // 云端每 15 分钟在 :07/:22/:37/:52 检查（北京时间），返回下一个检查点。
  // 检查点不等于一定同步：未到 due 窗口时云端会轻量跳过。
  const bj = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }))
  const next = new Date(bj)
  const minute = [7, 22, 37, 52].find(m => m > bj.getMinutes())
  if (minute === undefined) { next.setHours(next.getHours() + 1); next.setMinutes(7, 0, 0) }
  else next.setMinutes(minute, 0, 0)
  return new Date(now.getTime() + (next.getTime() - bj.getTime()))
}
// 五态统一：loading / success / empty / error / stale，优先级 error > loading > empty > stale。
export type AsyncStateKind = 'loading' | 'success' | 'empty' | 'error' | 'stale'
export function asyncState(opts: { loading?: boolean; error?: unknown; empty?: boolean; stale?: boolean }): AsyncStateKind {
  if (opts.error) return 'error'
  if (opts.loading) return 'loading'
  if (opts.empty) return 'empty'
  if (opts.stale) return 'stale'
  return 'success'
}
// 赛季按开球日期推算（8 月至次年 7 月），仅作标注，不冒充官方赛季字段。
export function seasonLabel(kickoff: string): string {
  const d = new Date(kickoff)
  if (Number.isNaN(d.getTime())) return ''
  const bj = new Date(d.toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }))
  const start = bj.getMonth() >= 7 ? bj.getFullYear() : bj.getFullYear() - 1
  return `${start}-${String(start + 1).slice(2)} 赛季（按开球日期推算）`
}
// 预测完整度：只陈述可核对事实，伤停覆盖未确认时明确说未知。
export function predictionCompleteness(opts: {
  xiCount: number; benchCount: number; officialPublished: boolean; pressCount: number
}): string[] {
  return [
    `名单完整度：首发 ${opts.xiCount}/11 人 · 替补名单 ${opts.benchCount} 人`,
    '伤停完整性未知：来源未确认覆盖全部伤停，无记录不代表全员健康',
    opts.officialPublished ? '官方首发：已公布，以正式名单为准' : '官方首发：尚未公布，当前为预测',
    opts.pressCount ? `媒体预测：已收录 ${opts.pressCount} 家` : '媒体预测：尚未收录',
  ]
}
// 外租档案与一队名单合并时，按英文名去重，避免已回归球员同时出现在外租名单。
export function archiveLoans<T extends { english: string; loan: string }>(archive: T[], currentEnglish: string[]): T[] {
  const norm = (v: string) => v.normalize('NFKD').toLowerCase().replace(/[^a-z]/g, '')
  const current = new Set(currentEnglish.map(norm))
  return archive.filter(p => p.loan && !current.has(norm(p.english)))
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
  { title: '战术工作台', body: '从预测带入阵容，分六个阶段排阵、画路线，再演示或模拟整套方案。进入工作台后，点右上角问号可重看分步导览。' },
  { title: '赛后回顾', body: '近期回顾看进球回放、媒体评论与球员赛后数据；数据由云端每 15 分钟检查、到期自动同步。' },
]
