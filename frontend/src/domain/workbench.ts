// MatchContext 是唯一持久化文档。仅在球场交互时投影为原有数字 ID 的 Board。
import { BOARD_PHASE_MAP, defaultContext, phasePosition, SIX_PHASES, type MatchContextState, type SquadPlayer, type BoardUiState, type SixPhase, type PitchPos } from './matchContext.ts'
import { clone, slots } from './tactics.ts'
import { applyShare, sharePayload, type SharePayload } from './share.ts'
import { readDrawing, validPoint } from './drawing.ts'
import type { Board, Entry, Phase } from '../types'

export const emptyUi=():BoardUiState=>({layers:{lanes:false,routes:false,block:false},motion:{follow:true,strength:65,opponent:false},
  settings:{},ball:{x:50,y:51},phaseBalls:{}})
const ballDefaults:Record<SixPhase,PitchPos>={
  BUILD_UP:{x:38,y:80},PROGRESSION:{x:50,y:51},FINAL_THIRD:{x:68,y:22},
  TRANSITION_DEFENSE:{x:64,y:32},OOP_LOW:{x:34,y:65},TRANSITION_ATTACK:{x:47,y:42}
}
export const phaseBall=(ui:BoardUiState,phase:SixPhase)=>({...ui.phaseBalls?.[phase]??ballDefaults[phase]})
export function restoreDocument(raw:SharePayload){
  const fail=()=>{throw Error('工作台文档格式或版本不兼容')}
  if(!raw||![1,2,undefined].includes(raw.v)||raw.homeSquad?.length!==11||!Array.isArray(raw.homeBench??[]))fail()
  const base=defaultContext()
  const data=sharePayload({...base,...raw})
  const ctx=defaultContext()
  applyShare(ctx,data)
  slots(ctx.homeFormation);slots(ctx.awayFormation)
  const scopes=SIX_PHASES.map(p=>p.key)
  if(!scopes.includes(ctx.activePhase)||!Number.isFinite(ctx.seed)||typeof ctx.awayName!=='string')fail()
  const players=[...ctx.homeSquad,...ctx.homeBench]
  if(new Set(players.map(p=>p.id)).size!==players.length)fail()
  for(const p of players){
    if(typeof p.name!=='string'||typeof p.role!=='string'||typeof p.id!=='string'||!p.id||Object.hasOwn(Object.prototype,p.id)||
      (p.nameEn!=null&&typeof p.nameEn!=='string')||!Object.keys(base.homeSquad[0].attrs).every(k=>Number.isFinite(p.attrs?.[k as keyof typeof p.attrs])))fail()
  }
  const ui=ctx.boardUi??=emptyUi()
  ui.settings??={}
  if(!ui.layers||!ui.motion||!validPoint(ui.ball)||!Number.isFinite(ui.motion.strength)||
    !Array.isArray(ctx.subPlans)||ctx.subPlans.some(p=>!p||!Number.isFinite(p.minute)))fail()
  ui.phaseBalls??={[ctx.activePhase]:{...ui.ball}}
  if(typeof ui.phaseBalls!=='object'||Array.isArray(ui.phaseBalls)||
    Object.entries(ui.phaseBalls).some(([key,p])=>!scopes.includes(key as SixPhase)||!validPoint(p))||
    (ui.planName!=null&&(typeof ui.planName!=='string'||ui.planName.length>30)))fail()
  if(ui.frames!==undefined){
    const ids=new Set(ctx.homeSquad.map(p=>p.id))
    if(!Array.isArray(ui.frames)||ui.frames.length>60)fail()
    for(const f of ui.frames){
      if(!f||typeof f.id!=='string'||!f.id||!scopes.includes(f.key)||
        typeof f.label!=='string'||!f.label.trim()||f.label.length>30||
        !Number.isFinite(f.duration)||f.duration<.5||f.duration>15||
        !validPoint(f.ball)||!['ground','low','high'].includes(f.flight)||
        !f.positions||Array.isArray(f.positions)||Object.keys(f.positions).length!==11||
        !ctx.homeSquad.every(p=>validPoint(f.positions[p.id]))||
        !f.bends||typeof f.bends!=='object'||Array.isArray(f.bends)||
        Object.entries(f.bends).some(([id,v])=>(id!=='$ball'&&!ids.has(id))||!Number.isFinite(v)||Math.abs(v)>1))fail()
    }
    if(new Set(ui.frames.map(f=>f.id)).size!==ui.frames.length)fail()
  }
  for(const points of [ctx.homePositions,...scopes.map(k=>ctx.sixPhaseTactics[k].positions)]){
    if(!points||typeof points!=='object'||Array.isArray(points)||!Object.values(points).every(validPoint))fail()
  }
  for(const params of [ctx.globalParams,...scopes.map(k=>ctx.sixPhaseTactics[k].params)])
    if(!Object.keys(base.globalParams).every(k=>Number.isFinite(params?.[k as keyof typeof params])))fail()
  ctx.drawings=ctx.drawings.map(d=>readDrawing(d,[...scopes,'lineup']))
  if(new Set(ctx.drawings.map(d=>d.id)).size!==ctx.drawings.length)fail()
  return clone(ctx)
}
export function projection(ctx:MatchContextState):Board {
  const ui=ctx.boardUi??emptyUi(), layout=slots(ctx.homeFormation)
  const entry=(p:SquadPlayer,i:number):Entry=>({
    ...layout[i],number:p.number,role:p.role,baseRole:p.baseRole||p.role,is_starter:true,
    player:{id:i+1,source:'workbench',external_id:p.id,name_zh:p.name,name_en:p.nameEn||p.name,
      number:p.number,position:p.position||p.role,photo_url:p.photo||'',nationality:'',in_city_roster:true}
  })
  const positions={} as Board['positions']
  for(const [phase,key] of Object.entries(BOARD_PHASE_MAP)){
    positions[phase as Phase]=Object.fromEntries(ctx.homeSquad.map((p,i)=>[i+1,{...phasePosition(ctx,key,p,i)}]))
  }
  return {xi:ctx.homeSquad.map(entry),bench:[],formation:ctx.homeFormation,positions,
    phase:Object.keys(BOARD_PHASE_MAP).find(k=>BOARD_PHASE_MAP[k]===ctx.activePhase)! as Phase,
    anchors:{},motion:{...ui.motion},layers:{...ui.layers},ball:phaseBall(ui,ctx.activePhase),settings:ui.settings as Board['settings']}
}

// 历史只存完成操作的快照，不包含模拟时间线和资源地址。
export function documentHistory(){
  const past:string[]=[],future:string[]=[]
  let current=''
  return {
    reset(value:string){past.length=future.length=0;current=value},
    record(value:string){
      if(value===current)return
      if(current)past.push(current)
      if(past.length>60)past.shift()
      future.length=0;current=value
    },
    step(redo:boolean){
      const next=(redo?future:past).pop()
      if(!next)return
      const target=redo?past:future
      target.push(current);current=next
      return JSON.parse(next) as SharePayload
    },
    state:()=>({undo:!!past.length,redo:!!future.length})
  }
}
