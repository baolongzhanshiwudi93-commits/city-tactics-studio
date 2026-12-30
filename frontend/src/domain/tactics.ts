// 沿用旧战术板的角色匹配代价，通过完整分配保持球员自然位置。
import type { Board, Entry, Phase, Point, Preset, PressPrediction, Squad } from '../types'

export const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
export const clamp = (value: number, min = 4, max = 96) => Math.min(max, Math.max(min, value))
export const shapes = ['4-3-3','4-2-3-1','4-4-2','4-1-4-1','4-4-1-1','4-3-1-2','4-1-3-2','4-2-2-2','4-5-1','4-2-4',
  '3-2-4-1','3-5-2','3-4-3','3-4-2-1','3-4-1-2','5-4-1','5-3-2','5-2-3']
const phaseKeys:Phase[]=['build','possession','attack','press','defend','transition']
type Family = 'gk' | 'cb' | 'fb' | 'dm' | 'cm' | 'am' | 'wide' | 'st'
const families: Family[] = ['cb', 'fb', 'dm', 'cm', 'am', 'wide', 'st']
const costs = [
  [0, 7, 25, 60, 120, 140, 160], [6, 0, 9, 18, 50, 14, 110],
  [17, 25, 0, 4, 15, 38, 70], [48, 28, 5, 0, 5, 15, 27],
  [90, 65, 22, 7, 0, 9, 8], [99, 24, 45, 19, 9, 0, 11],
  [160, 120, 80, 39, 13, 12, 0],
]
export function family(role: string, fallback = 'MF'): Family {
  if (/^(G|GK)$|门将/.test(role)) return 'gk'
  if (/CB|CD|中后卫|中卫/.test(role)) return 'cb'
  if (/WB|LB|RB|后卫|翼卫/.test(role)) return 'fb'
  if (/DM|后腰/.test(role)) return 'dm'
  if (/AM|前腰|内锋/.test(role)) return 'am'
  if (/^(LW|RW|LF|RF)|边锋|[左右边]前卫/.test(role)) return 'wide'
  if (/^(F|CF|ST)$|中锋|前锋/.test(role)) return 'st'
  if (/^(M|MF|CM)|中场|中前卫/.test(role)) return 'cm'
  return ({ GK: 'gk', DF: 'cb', MF: 'cm', FW: 'st' } as const)[fallback] || 'cm'
}
export function slots(code: string): (Point & { role: string; grid: string })[] {
  if (!/^[1-5](?:-[1-5]){1,4}$/.test(code)) throw new Error('无效阵型。')
  const lines = [1, ...code.split('-').map(Number)]
  if (lines.reduce((a, b) => a + b, 0) !== 11) throw new Error('阵型需要 11 个位置。')
  return lines.flatMap((count, row) => Array.from({ length: count }, (_, col) => {
    let role = 'CM'
    if (!row) role = 'GK'
    else if (row === 1) {
      const flank = count === 5 ? 'WB' : 'B'
      role = count >= 4 && col === 0 ? `L${flank}` : count >= 4 && col === count - 1 ? `R${flank}` : 'CB'
    }
    else if (row === lines.length - 1) role = count >= 3 && (col===0||col===count-1) ? (col === 0 ? 'LW' : 'RW') : 'ST'
    else if (row === 2 && lines.length >= 5 && count<=2) role = 'DM'
    else if (count >= 4 && (col === 0 || col === count - 1)) {
      role = (col === 0 ? 'L' : 'R') + (lines[1] === 3 ? 'WB' : 'W')
    }
    else if (row === lines.length - 2 && lines.length >= 5) role = count<=2?'AM':col === 0 ? 'LW' : col === count - 1 ? 'RW' : 'AM'
    return { role, grid: `${row + 1}:${col + 1}`,
      x: 50 + (col - (count - 1) / 2) * Math.min(26, 76 / Math.max(1, count - 1)),
      y: row === 0 ? 92 : 77 - (row - 1) * 60 / (lines.length - 2) }
  }))
}
export function assign(players: Entry[], code: string): Entry[] {
  const target = slots(code)
  if (players.length !== 11) throw new Error('场上必须保留 11 名球员。')
  const weights = players.map(p => target.map(t => {
    const original = p.baseRole || p.role
    const a = /^AM-[LR]$/.test(original) ? 'wide' : family(original, p.player.position), b = family(t.role)
    if (a === 'gk' || b === 'gk') return a === b ? 0 : 10000
    const side = /^(L|左)|-L$/.test(original) ? -1 : /^(R|右)|-R$/.test(original) ? 1 : 0
    const cost = t.role.endsWith('WB') && a === 'wide' ? 12 : costs[families.indexOf(a)]![families.indexOf(b)]!
    return cost + (side * (t.x - 50) < 0 ? 12 : 0)
  }))
  const memo = new Map<number, number>(), choices = new Map<number, number>()
  function best(i: number, mask: number): number {
    if (i === players.length) return 0
    if (memo.has(mask)) return memo.get(mask)!
    let min = Infinity
    for (let j = 0; j < target.length; j++) if (!(mask & (1 << j))) {
      const value = weights[i]![j]! + best(i + 1, mask | (1 << j))
      if (value < min) { min = value; choices.set(mask, j) }
    }
    memo.set(mask, min)
    return min
  }
  best(0, 0)
  let mask = 0
  return players.map(p => {
    const j = choices.get(mask)!
    mask |= 1 << j
    return { ...p, baseRole: p.baseRole || p.role, ...target[j]!, is_starter: true }
  })
}
export function phasePoints(entries: Entry[], phase: Phase, preset: Preset = 'balanced', width = 60): Record<string, Point> {
  return Object.fromEntries(entries.map(p => {
    const keeper = family(p.baseRole || p.role, p.player.position) === 'gk'
    let x = p.x ?? 50, y = p.y ?? 50
    if (!keeper) {
      if (phase === 'build') y = Math.min(84, y + (y > 45 ? 4 : 7))
      if (phase === 'possession') y -= 2
      if (phase === 'attack') y = .84*y - 1
      if (phase === 'press') { y = .87*y+1; x=50+(x-50)*.82 }
      if (phase === 'defend') y = 30 + y * .66
      if (phase === 'transition') y -= 3
      if (preset === 'press') y -= 10
      if (preset === 'counter') y = y * .85 + 9
      if (preset === 'patient') y = y * .88 + 8
      // 纵向给门将留出空间；整条线同比例伸缩，避免两个边路位置一起贴边。
      y = Math.min(y, 77)
      x = 50 + (x - 50) * clamp((width / 60) * (preset === 'wide' ? 1.16 : preset === 'counter' ? .85 : 1), .8, 1.1)
    }
    return [p.player.id, { x: clamp(x, 8, 92), y: clamp(y, 8, 91) }]
  }))
}
export function newBoard(squad: Squad): Board {
  const xi = squad.entries.filter(p => p.is_starter).map(p => ({ ...clone(p), baseRole: p.role }))
  if (xi.length !== 11 || xi.some(p => p.x === null || p.y === null)) throw new Error('首发名单或站位不完整。')
  return {
    formation: squad.formation, xi, bench: clone(squad.entries.filter(p => !p.is_starter)),
    phase: 'possession',
    positions: Object.fromEntries(phaseKeys
      .map(phase => [phase, phasePoints(xi, phase)])) as Board['positions'],
    ball: { x: 50, y: 51 },
    motion: { follow:true, strength:65, opponent:false }, anchors: {},
    settings: Object.fromEntries(phaseKeys.map(k =>
      [k, {width:60, preset:'balanced'}])) as Board['settings'],
    layers: { lanes: false, routes: false, block: false },
  }
}

// 媒体只提供阵型和名单，坐标按该阵型生成，不能沿用另一套阵容的落点。
export function referenceBoard(squad: Squad, press?: PressPrediction): Board {
  if (!press) return newBoard(squad)
  const byId = new Map(squad.entries.map(p => [p.player.external_id, p]))
  const layout = slots(press.formation)
  if (new Set(press.xi).size !== 11 || press.xi.length !== 11 || press.xi.some(id => !byId.has(id))) {
    throw new Error('预测阵容不完整。')
  }
  const xi = press.xi.map((id, i) => ({ ...byId.get(id)!, ...layout[i], is_starter:true }))
  const bench = squad.entries.filter(p => !press.xi.includes(p.player.external_id))
    .map(p => ({ ...p, is_starter:false, grid:null, x:null, y:null }))
  return newBoard({ ...squad, formation:press.formation, entries:[...xi, ...bench] })
}

const metres = (a:Point,b:Point) => Math.hypot(.68*(a.x-b.x),1.05*(a.y-b.y))
function shift(p:Point, role:Family, defending:boolean, from:Point, ball:Point, strength:number): Point {
  const dx = (ball.x-from.x)*strength/100, dy = (ball.y-from.y)*strength/100
  if (!dx && !dy) return { ...p }
  const near = 1 - Math.min(metres(p,ball)/46,1)
  const lateral = role==='gk' ? .13 : defending ? .46+near*.32 : role==='wide' ? .16 : .32+near*.32
  const vertical = role==='gk' ? .095 : role==='cb' ? .32 : defending ? .32+near*.23 : .51+near*.23
  // 边线附近逐渐压缩位移，不把同一条线上的球员挤成一个点。
  const move = (v:number,delta:number,min:number,max:number) => {
    const space = Math.max(0,delta>0 ? max-v : v-min)
    return space ? v + space*Math.tanh(delta/space) : v
  }
  return { x:move(p.x,dx*lateral,role==='gk'?33:8,role==='gk'?67:92), y:move(p.y,dy*vertical,8,91) }
}

// 每个阶段始终从同一个基准计算，连续拖动再回原点不产生累计误差。
export function moveBall(board: Board, point: Point) {
  const phase = board.phase
  if (board.motion.follow && board.motion.strength) {
    const anchor = board.anchors[phase] ??= { ball:{ ...board.ball }, positions:clone(board.positions[phase]) }
    for (const {player,role} of board.xi) {
      board.positions[phase][player.id] = shift(anchor.positions[player.id], family(role,player.position),
        phase==='defend', anchor.ball,point,board.motion.strength)
    }
  } else delete board.anchors[phase]
  board.ball = point
}
export function simulation(board: Board, opponentFormation='4-4-2') {
  const block = slots(opponentFormation).map(p=>({x:100-p.x, y:100-p.y, role:p.role}))
  const { ball,phase } = board
  const base = board.anchors[phase]?.ball || ball
  const opponents = board.motion.opponent ? block.map(p=>shift(p,family(p.role),phase!=='defend',base,ball,board.motion.strength)) : []
  const spots = board.xi.map(p=>board.positions[phase][p.player.id])
  const out = spots.filter((_,i)=>board.xi[i].player.position!=='GK')
  const span = (axis:'x'|'y', factor:number) => {
    const values = out.map(p=>p[axis])
    return ((Math.max(...values)-Math.min(...values))*factor).toFixed(1)
  }
  const count = (points:Point[]) => points.filter(p=>metres(p,ball)<=15).length
  const lane = ['左路','左肋','中路','右肋','右路'][clamp(Math.floor(ball.x/20),0,4)]
  const zone = ball.y<100/3?'前场':ball.y<200/3?'中场':'后场'
  return { width:span('x',.68), depth:span('y',1.05), area:`${zone} · ${lane}`, opponents,
    city:count(spots), rival:count(opponents) }
}

export function replacePlayer(board: Board, outId: number, inId: number): Board {
  const next = clone(board), outIndex = next.xi.findIndex(p => p.player.id === outId)
  const inIndex = next.bench.findIndex(p => p.player.id === inId)
  if (outIndex < 0 || inIndex < 0) throw new Error('请选择一名场上球员和一名替补。')
  const outgoing = next.xi[outIndex]!, incoming = next.bench[inIndex]!
  const a = family(outgoing.baseRole || outgoing.role, outgoing.player.position)
  const b = family(incoming.baseRole || incoming.role, incoming.player.position)
  if ((a === 'gk') !== (b === 'gk')) throw new Error('门将位置请选择门将替补。')
  next.xi[outIndex] = { ...incoming, role: outgoing.role, baseRole: incoming.baseRole || incoming.role,
    x: outgoing.x, y: outgoing.y, grid: outgoing.grid, is_starter: true }
  next.bench[inIndex] = { ...outgoing, is_starter: false, x: null, y: null, grid: null }
  for (const points of Object.values(next.positions)) {
    points[inId] = points[outId]!
    delete points[outId]
  }
  for (const anchor of Object.values(next.anchors)) {
    anchor.positions[inId] = anchor.positions[outId]
    delete anchor.positions[outId]
  }
  return next
}
export function validateBoard(raw: unknown, squad: Squad): Board {
  const value = raw as Board
  const original = newBoard(squad)
  if (!value || typeof value !== 'object' || !Array.isArray(value.xi) || !Array.isArray(value.bench)) throw new Error('无效的战术文件。')
  const pool = new Map([...original.xi, ...original.bench].map(p => [p.player.id, p]))
  const all = [...value.xi, ...value.bench]
  if (value.xi.length !== 11 || all.length !== pool.size || new Set(all.map(p => p.player?.id)).size !== pool.size
    || all.some(p => !pool.has(p.player?.id))) throw new Error('战术文件与当前比赛名单不一致。')
  slots(value.formation)
  if (!phaseKeys.includes(value.phase)) throw new Error('无效的比赛阶段。')
  for (const phase of ['attack','press'] as const) {
    if (value.positions && !value.positions[phase]) value.positions[phase]=phasePoints(value.xi,phase)
  }
  const validPhases = Object.keys(original.positions) as Phase[]
  for (const phase of validPhases) {
    if (!value.positions?.[phase]) throw new Error('缺少阶段站位。')
    for (const p of value.xi) {
      const point = value.positions[phase][p.player.id]
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)
        || point.x < 0 || point.x > 100 || point.y < 0 || point.y > 100) throw new Error('存在无效的球员坐标。')
    }
  }
  // 丢弃未知阶段和多余的落点，避免切换阵型时引用不存在的设置。
  value.positions = Object.fromEntries(validPhases.map(phase => [phase,
    Object.fromEntries(value.xi.map(p => [p.player.id, value.positions[phase][p.player.id]])),
  ])) as Board['positions']
  const point = value.ball
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new Error('无效的足球位置。')
  // 导入只接受坐标和战术设置，球员资料始终来自当前接口。
  value.xi = value.xi.map(p => ({ ...pool.get(p.player.id)!, is_starter: true,
    role: typeof p.role === 'string' ? p.role.slice(0, 48) : pool.get(p.player.id)!.role,
    baseRole: pool.get(p.player.id)!.role, x: p.x, y: p.y, grid: p.grid }))
  value.bench = value.bench.map(p => ({ ...pool.get(p.player.id)!, is_starter: false, x: null, y: null, grid: null }))
  if (value.xi.filter(p => family(p.baseRole || p.role, p.player.position) === 'gk').length !== 1) {
    throw new Error('场上必须有且仅有一名门将。')
  }
  value.layers = { lanes: !!value.layers?.lanes, routes: !!value.layers?.routes, block: !!value.layers?.block }
  value.settings = Object.fromEntries((Object.keys(original.settings) as Phase[]).map(phase => {
    const setting = value.settings?.[phase]
    return [phase, { width: clamp(Number(setting?.width) || 60, 40, 80),
      preset: ['balanced','wide','press','counter','patient'].includes(setting?.preset) ? setting.preset : 'custom' }]
  })) as Board['settings']
  for (const p of value.xi) {
    if (![p.x, p.y].every(n => typeof n === 'number' && n >= 0 && n <= 100)) throw new Error('阵型坐标无效。')
  }
  value.ball = { x: clamp(point.x), y: clamp(point.y) }
  value.motion = { follow:value.motion?.follow !== false, opponent:value.motion?.opponent === true,
    strength:Number.isFinite(value.motion?.strength) ? clamp(value.motion.strength,0,100) : 65 }
  const anchors = value.anchors
  value.anchors = {}
  const valid = (p?:Point) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x>=0 && p.x<=100 && p.y>=0 && p.y<=100
  for (const phase of validPhases) {
    const a = anchors?.[phase]
    if (a && valid(a.ball) && value.xi.every(p=>valid(a.positions?.[p.player.id]))) value.anchors[phase] = a
  }
  return clone(value)
}
