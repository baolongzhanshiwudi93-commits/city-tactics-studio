// 六阶段演示直接取工作台的投影；中间帧仅用于显示，不写入战术或撤销栈。
import { SIX_PHASES, effectiveParams, type MatchContextState, type PitchPos, type SequenceFrame, type SixPhase } from './matchContext.ts'
import { projection } from './workbench.ts'
import type { Board } from '../types'

export function captureFrame(ctx:MatchContextState,key:SixPhase,board=projection({...ctx,activePhase:key})):SequenceFrame {
  const phase=SIX_PHASES.find(p=>p.key===key)!
  return {
    id:crypto.randomUUID(),key,label:phase.label,duration:3,flight:'ground',bends:{},
    positions:Object.fromEntries(ctx.homeSquad.map((p,i)=>[p.id,{...board.positions[board.phase][i+1]}])),
    ball:{...board.ball}
  }
}
export function phaseSequence(ctx:MatchContextState,custom:SequenceFrame[] = []) {
  let start=0
  const source=custom.length ? custom : SIX_PHASES
  return source.map(({key,label},i)=>{
    const board=projection({...ctx,activePhase:key})
    const params=effectiveParams(ctx,key)
    const stored=custom[i]
    if(stored){
      board.ball={...stored.ball}
      board.motion.follow=false
      board.positions[board.phase]=Object.fromEntries(ctx.homeSquad.map((p,j)=>[j+1,{...stored.positions[p.id]}]))
    }
    const duration=stored?.duration??(i===SIX_PHASES.length-1 ? 1.6 : 3.9-params.tempo*1.6)
    const frame={key,label,board,start,duration,params,stored}
    start+=duration
    return frame
  })
}
export type Sequence=ReturnType<typeof phaseSequence>
export function frameAt(frames:Sequence,time:number) {
  const i=frames.findIndex(f=>time<f.start+f.duration)
  return i<0 ? frames.length-1 : i
}
export function progressAt(f:Sequence[number],time:number) {
  const hold=f.stored?0:1
  const t=Math.max(0,Math.min(1,(time-f.start-hold)/(f.duration-hold)))
  return t*t*(3-2*t)
}
// 按位移的法线方向弯曲，起止点始终与用户记录的站位重合。
export function routePoint(p:PitchPos,q:PitchPos,k:number,bend=0){
  const curve=2*k*(1-k)*bend
  const bound=(n:number)=>Math.max(0,Math.min(100,n))
  return {x:bound(p.x+(q.x-p.x)*k-(q.y-p.y)*curve),y:bound(p.y+(q.y-p.y)*k+(q.x-p.x)*curve)}
}
export function interpolatePhase(frames:Sequence,index:number,time:number):Board {
  const f=frames[index], a=f.board, b=frames[index+1]?.board
  const k=progressAt(f,time)
  if(!b||!k)return a
  const bends=f.stored?.bends
  const positions=Object.fromEntries(a.xi.map(({player:{id,external_id}})=>
    [id,routePoint(a.positions[a.phase][id],b.positions[b.phase][id],k,bends?.[external_id])]))
  return {...a,ball:routePoint(a.ball,b.ball,k,bends?.$ball),positions:{...a.positions,[a.phase]:positions}}
}
