// 同一比赛的比分、名单和时间只转换一次。预设仅补充解说和动画脚本。
import { getJson } from '../api'
import { playerName, eventName, positionName } from '../types'
import type { Squad, Player, Goal, Page, ReplayMatch, Match, Injury, Entry } from '../types'
import { slots } from './tactics'

const clubs:Record<string,string>={
  'Newcastle United':'纽卡斯尔联',Everton:'埃弗顿','Hull City':'赫尔城','Bradford City':'布拉德福德城',
  Chelsea:'切尔西',Barcelona:'巴塞罗那',Brentford:'布伦特福德','Leeds United':'利兹联',Arsenal:'阿森纳',
  Napoli:'那不勒斯',Fulham:'富勒姆','Tottenham Hotspur':'热刺','Manchester United':'曼联',Liverpool:'利物浦',
  'Nottingham Forest':'诺丁汉森林','Crystal Palace':'水晶宫','Coventry City':'考文垂','Exeter City':'埃克塞特城',
  Lens:'朗斯','Sporting CP':'葡萄牙体育','Aston Villa':'阿斯顿维拉','AFC Bournemouth':'伯恩茅斯',
  'Brighton & Hove Albion':'布莱顿','Ipswich Town':'伊普斯维奇',Sunderland:'桑德兰','Norwich City':'诺维奇',
  'Paris Saint-Germain':'巴黎圣日耳曼','FC Porto':'波尔图','RB Leipzig':'莱比锡','AEK Athens':'雅典 AEK',
}
export const opponent=(m:Match)=>m.opponent_zh||clubs[m.opponent_en]||m.opponent_en
export const beijing=(value:string)=>new Date(value).toLocaleString('zh-CN',{
  timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
export const title=(m:Match)=>m.is_home?`曼城 vs ${opponent(m)}`:`${opponent(m)} vs 曼城`
export const score=(m:Match,a=m.city_score,b=m.opponent_score)=>m.is_home?`${a} - ${b}`:`${b} - ${a}`
export const matchGoals=(m:ReplayMatch)=>m.events.filter(e=>!e.shootout&&(e.scoringPlay||e.type==='own-goal'||/^goal(?:-|$)/.test(e.type)))
export const recent=()=>getJson<Page<ReplayMatch>>('matches/?status=finished&page_size=10&lineups=1')
export function reserves(entries:Entry[],injuries:Injury[]){
  const eligible=entries.filter(e=>!injuries.some(i=>!i.doubtful&&i.player.id===e.player.id))
  const result:Entry[]=[]
  for(const [pos,n] of [['GK',1],['DF',3],['MF',3],['FW',2]] as const)
    result.push(...eligible.filter(e=>e.player.position===pos).slice(0,n))
  return [...result,...eligible.filter(e=>!result.includes(e)&&e.player.position!=='GK')].slice(0,9)
}
const roles:Record<string,string>={GK:'门将',G:'门将',CB:'中卫',LB:'左后卫',RB:'右后卫',LWB:'左翼卫',RWB:'右翼卫',
  DM:'后腰',CM:'中场',AM:'前腰',LW:'左边锋',RW:'右边锋',ST:'中锋',F:'中锋','CD-L':'左中卫','CD-R':'右中卫',
  'AM-L':'左边锋','AM-R':'右边锋','CM-L':'左中场','CM-R':'右中场',LM:'左前卫',RM:'右前卫'}
function toSide(s:Squad,away:boolean,events:Goal[],injuries:Injury[]){
  const xi=s.entries.filter(p=>p.is_starter).sort((a,b)=>a.grid!.localeCompare(b.grid!))
  const others=s.entries.filter(p=>!p.is_starter)
  const bench=s.kind==='predicted'?reserves(others,injuries):others
  return {
    xi:xi.map((e,i)=>({name:playerName(e.player),number:e.number??0,role:roles[e.role]||roles[slots(s.formation)[i].role]||positionName(e.player.position),
      x:away?100-e.x!:e.x!,y:away?100-e.y!:e.y!,pid:e.player.external_id})),
    bench:bench.map(e=>[playerName(e.player),e.number??0,roles[e.role]||positionName(e.player.position),
      events.find(ev=>ev.type==='substitution'&&ev.participants?.[0]?.id===e.player.external_id)?.minute||''])
  }
}
export function presetFor(m:ReplayMatch,prediction?:Squad,injuries:Injury[]=[]){
  const city=m.official?.city||prediction,opp=m.official?.opp
  if(!city||(!opp&&!prediction))return
  const home=toSide(city,false,m.events,injuries),away=opp&&toSide(opp,true,m.events,[])
  const byId=new Map<string,Player>()
  for(const e of [...city.entries,...opp?.entries||[]])byId.set(e.player.external_id,e.player)
  function name(p?:{id:string;name:string}){return p&&byId.has(p.id)?playerName(byId.get(p.id)!):eventName(p)||''}
  let ours=0,theirs=0
  const goals=matchGoals(m).map(e=>{
    const own=e.type==='own-goal',team=e.team_id==='382'?'city':'opp'
    if(team==='city')ours++;else theirs++
    return {minute:e.minute,team,scorer:name(e.participants?.[0]),assist:own?'':name(e.participants?.[1]),
      score:score(m,ours,theirs),kind:own?'owngoal':'ground',ownGoal:own,
      desc:own?'乌龙球 · OG':'进球 · 跑位及球高为示意',event:e}
  })
  const changes=[]
  let index=1
  for(const e of m.events){
    if(goals.some(g=>g.event===e))index++
    const [first,second]=e.participants||[]
    const side=e.team_id==='382'?'city':'opp'
    if(e.type==='substitution'&&first&&second)changes.push([index,side,name(second),name(first)])
    if(['red-card','second-yellow-card','yellow-red-card'].includes(e.type)&&first)changes.push([index,side,name(first)])
  }
  const stamp=beijing(m.kickoff),predicted=!!prediction
  return {id:`espn-${m.external_id}`,revision:city.id,category:predicted?'next':'recent',predicted,
    kickoff:m.kickoff,kickoffBeijing:stamp,date:stamp.slice(0,10).replaceAll('/','-'),meta:`北京时间 ${stamp} · ${m.competition} · ${m.venue}`,
    title:title(m),opponentName:opponent(m),formation:city.formation,opponentFormation:opp?.formation,
    players:home.xi,opponents:away?.xi,bench:{city:home.bench,opp:away?.bench||[]},changes,goals,
    score:predicted?(city.kind==='official'?'已公布首发':'赛前预测'):score(m),manager:city.manager,
    note:city.kind==='predicted'?'本站推算 · 非正式名单':'ESPN 比赛名单 · 跑位示意还原',points:[],
    sourceLabel:'ESPN',sourceUrl:`https://www.espn.com/soccer/match/_/gameId/${m.external_id}`}
}
