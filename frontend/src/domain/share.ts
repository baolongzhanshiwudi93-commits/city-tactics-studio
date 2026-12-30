// 工作台分享：阵容+六阶段+换人计划+种子 → URL hash（gzip 压缩，失败降级明文 base64url）。
// 不含 timeline/头像 URL（导入后按姓名重挂卡通头像），避免链接过长与旧资源路径失效。
import type { MatchContextState } from './matchContext'

export interface SharePayload {
  v: 1
  homeSquad: MatchContextState['homeSquad']
  homeBench: MatchContextState['homeBench']
  homeFormation: string
  homePositions: MatchContextState['homePositions']
  subPlans: MatchContextState['subPlans']
  awayTeamId: string
  awayName: string
  awayFormation: string
  activePhase: MatchContextState['activePhase']
  sixPhaseTactics: MatchContextState['sixPhaseTactics']
  globalParams: MatchContextState['globalParams']
  paramMode: MatchContextState['paramMode']
  appliedPreset: string
  drawings: MatchContextState['drawings']
  seed: number
}

const stripPhoto = (list: MatchContextState['homeSquad']) => list.map(({ photo: _p, ...rest }) => rest)
export function sharePayload(ctx: MatchContextState): SharePayload {
  return {
    v: 1,
    homeSquad: stripPhoto(ctx.homeSquad) as SharePayload['homeSquad'],
    homeBench: stripPhoto(ctx.homeBench) as SharePayload['homeBench'],
    homeFormation: ctx.homeFormation,
    homePositions: ctx.homePositions,
    subPlans: ctx.subPlans,
    awayTeamId: ctx.awayTeamId,
    awayName: ctx.awayName,
    awayFormation: ctx.awayFormation,
    activePhase: ctx.activePhase,
    sixPhaseTactics: ctx.sixPhaseTactics,
    globalParams: ctx.globalParams,
    paramMode: ctx.paramMode,
    appliedPreset: ctx.appliedPreset,
    drawings: ctx.drawings,
    seed: ctx.seed,
  }
}

const b64url = (bytes: Uint8Array) => {
  let s = ''
  bytes.forEach(b => { s += String.fromCharCode(b) })
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const unb64url = (text: string) => {
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(s, c => c.charCodeAt(0))
}
async function pipe(bytes: Uint8Array, stream: TransformStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream))
  return new Uint8Array(await out.arrayBuffer())
}

/** 编码为 hash 值：g.<gzip> 优先，环境不支持 CompressionStream 时 p.<明文>。 */
export async function encodeShare(ctx: MatchContextState): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(sharePayload(ctx)))
  try {
    if (typeof CompressionStream !== 'undefined')
      return 'g.' + b64url(await pipe(bytes, new CompressionStream('gzip')))
  } catch { /* 降级明文 */ }
  return 'p.' + b64url(bytes)
}

export async function decodeShare(value: string): Promise<SharePayload | null> {
  try {
    const [kind, body] = [value.slice(0, 1), value.slice(2)]
    if (!body || (kind !== 'g' && kind !== 'p')) return null
    let bytes: Uint8Array = unb64url(body)
    if (kind === 'g') bytes = await pipe(bytes, new DecompressionStream('gzip'))
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as SharePayload
    if (parsed.v !== 1 || !Array.isArray(parsed.homeSquad) || parsed.homeSquad.length !== 11) return null
    return parsed
  } catch { return null }
}

/** 把分享载荷还原进 MatchContext（保留 timeline 为空，头像由视图按姓名重挂）。 */
export function applyShare(ctx: MatchContextState, payload: SharePayload): void {
  const phases = ctx.sixPhaseTactics
  Object.assign(ctx, payload, { timeline: [], lastRunDebug: '' })
  for (const key of Object.keys(phases) as (keyof typeof phases)[])
    ctx.sixPhaseTactics[key] = { ...phases[key], ...(payload.sixPhaseTactics?.[key] ?? {}) }
}
export const shareHash = (encoded: string) => `#match=${encoded}`
export function parseShareHash(hash: string): string | null {
  const m = hash.match(/#match=([A-Za-z0-9._-]+)/)
  return m ? m[1] : null
}
