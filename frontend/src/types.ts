// 与后端字段保持一致，比赛中的号码和位置独立于球员资料。
export interface Player {
  id: number; source: string; external_id: string; name_zh: string; name_en: string
  number: number | null; position: string; photo_url: string; nationality: string
  in_city_roster: boolean
}
export interface Point { x: number; y: number }
export interface Entry {
  player: Player; number: number | null; role: string; is_starter: boolean
  grid: string | null; x: number | null; y: number | null; baseRole?: string
}
export interface Match {
  id: number; source: string; external_id: string; kickoff: string; competition: string; competition_en: string
  opponent_zh: string; opponent_en: string; is_home: boolean; venue: string
  status: string; city_score: number | null; opponent_score: number | null
}
export interface PressPrediction {
  publisher: string; url: string; published: string; formation: string; xi: string[]
}
export interface Squad {
  id: number; match: Match; side: string; kind: 'official' | 'predicted'; revision: number
  formation: string; manager: string; captured_at: string; entries: Entry[]
  last_success: string | null; sync_failed: boolean
  press_predictions?: PressPrediction[]
  official?: Partial<Record<'city'|'opp',Squad>>
}
export interface Injury {
  match?: number|null
  id: number; player: Player; kind: string; doubtful: boolean; reason_zh: string; reason_en: string
}
export interface Page<T> {
  count: number; next: string | null; previous: string | null; results: T[]
  coverage_confirmed?: boolean
}
export interface Goal {
  id: string; type: string; minute?: string; team_id?: string; scoringPlay?: boolean; seconds?:number; shootout?:boolean
  participants?: { id: string; name: string }[]
  fieldPositionX?: number; fieldPositionY?: number
  fieldPosition2X?: number; fieldPosition2Y?: number
}
export interface MediaArticle { source:string; title:string; summary:string; url:string; published:string|null;
  title_zh?:string; summary_zh?:string }
export interface PlayerStat { id:string; name:string; number:number|null; position:string; role:string;
  starter:boolean; minutes:number; rating:number; stats:Record<string,number> }
export interface ReplayMatch extends Match { events: Goal[]; official?:Squad['official']; source_url?:string;
  media?: { articles: MediaArticle[]; checked_at: string|null };
  player_stats?: { sides: Partial<Record<'city'|'opp',{team:string;players:PlayerStat[]}>>; checked_at: string|null } }
export type Phase = 'build' | 'possession' | 'attack' | 'press' | 'defend' | 'transition'
export type Preset = 'balanced' | 'wide' | 'press' | 'counter' | 'patient'
export interface Board {
  formation: string; xi: Entry[]; bench: Entry[]; phase: Phase
  positions: Record<Phase, Record<string, Point>>; ball: Point
  motion: { follow: boolean; strength: number; opponent: boolean }
  anchors: Partial<Record<Phase, { ball: Point; positions: Record<string, Point> }>>
  layers: { lanes: boolean; routes: boolean; block: boolean }
  settings: Record<Phase, { width: number; preset: Preset | 'custom' }>
}
export const phases: { id: Phase; name: string }[] = [
  { id: 'build', name: '出球' }, { id: 'possession', name: '控球' },
  { id: 'attack', name: '进攻三区' }, { id: 'press', name: '丢球反抢' },
  { id: 'defend', name: '防守' }, { id: 'transition', name: '反击' },
]
export const presets: { id: Preset; name: string }[] = [
  { id: 'balanced', name: '均衡站位' }, { id: 'patient', name: '短传组织' },
  { id: 'wide', name: '边路拉开' }, { id: 'press', name: '高位压迫' },
  { id: 'counter', name: '紧凑反击' },
]
// 仅按已核对过的供应商 ID 匹配旧站头像，不用号码猜人。
export const eventName = (p?: { id?: string | number; name?: string }) =>
  p && (names[String(p.id)] || p.name)
const names: Record<string,string> = {
  217092:'多纳鲁马',234878:'迪亚斯',238472:'安德森',265907:'格伊',268641:'恩迪亚耶',
  253989:'哈兰德',298008:'谢尔基',283672:'多库',285450:'恩佐·费尔南德斯',
  299910:'格瓦迪奥尔',303785:'努内斯',167192:'鲁利',373927:'布阿迪',273292:'塞梅尼奥',
  362211:'胡桑诺夫',250787:'福登',325564:'刘易斯',154595:'科瓦契奇',272512:'艾特·努里',
  328464:'奥赖利',361434:'雷斯',177545:'贝蒂内利',
  382966:'阿兰',395463:'麦卡杜',390094:'布雷思韦特',410320:'桑巴',
  3129530:'奥利弗',413855:'沙博',
}
export const playerName = (p: Player) => p.name_zh || (p.source==='espn' && names[p.external_id]) || p.name_en
export const positionName = (p: string) => ({ GK: '门将', DF: '后卫', MF: '中场', FW: '前锋', UN: '待确认' }[p] || p)
