// 业务坐标独立于画布和 DPR。竖场固定 3:4，变换按等距空间计算。
import type { PitchPos as P, SixPhase } from './matchContext'

export const kinds = ['pass','curve','run','overlap','pen','rect','circle','polygon','text','zone','coverage'] as const
export type DrawingKind = typeof kinds[number]
export type Tool = DrawingKind | 'drag' | 'select' | 'erase'
export type Scope = SixPhase | 'lineup'
export type Layer = 'route' | 'zone' | 'annotation'
export interface DrawingStyle {
  color:string; width:number; opacity:number; dashed:boolean; reverse:boolean
}
export interface TacticalDrawing {
  id:string; kind:DrawingKind; scope:Scope; layer:Layer; points:P[]; style:DrawingStyle
  text?:string; playerId?:string; angle?:number; size?:number
}
export const round = (n:number) => Math.round(n*100)/100
export const point = (x:number,y:number) => ({x:round(Math.max(0,Math.min(x,100))),y:round(Math.max(0,Math.min(y,100)))})
export const distance = (a:P,b:P) => Math.hypot(a.x-b.x,(a.y-b.y)*4/3)
export const curved = (k:DrawingKind) => k==='curve'||k==='overlap'
export const circular = (k:DrawingKind) => k==='circle'||k==='coverage'
export const layerOf = (kind:DrawingKind):Layer => ['text','pen'].includes(kind)?'annotation':
  ['pass','run','curve','overlap'].includes(kind)?'route':'zone'
export function defaults(kind:DrawingKind):DrawingStyle {
  const dashed = kind==='run'||kind==='overlap'
  return {color:dashed?'#ffda65':layerOf(kind)==='zone'?'#53e6e0':'#ffffff',width:3,opacity:1,dashed,reverse:false}
}
export function geometry(kind:DrawingKind,a:P,b:P):P[] {
  if(curved(kind)) return [a,point((a.x+b.x)/2+(a.y-b.y)*.36,(a.y+b.y)/2+(b.x-a.x)*.21),b]
  if(kind==='rect'||kind==='zone') return [a,{x:b.x,y:a.y},b,{x:a.x,y:b.y}]
  return [a,b]
}
export function transform(d:TacticalDrawing,dx=0,dy=0,scale=1,angle=0):TacticalDrawing {
  const xs=d.points.map(p=>p.x), ys=d.points.map(p=>p.y)
  const cx=(Math.max(...xs)+Math.min(...xs))/2, cy=(Math.max(...ys)+Math.min(...ys))/2
  const t=angle*Math.PI/180
  const projected=d.points.map(p=>{
    const x=(p.x-cx)*scale,y=(p.y-cy)*scale*4/3
    return {x:cx+x*Math.cos(t)-y*Math.sin(t),y:cy+(x*Math.sin(t)+y*Math.cos(t))*.75}
  })
  function limit(axis:'x'|'y',delta:number){
    const values=projected.map(p=>p[axis])
    return Math.min(100-Math.max(...values),Math.max(-Math.min(...values),delta))
  }
  const x=limit('x',dx), y=limit('y',dy)
  if(projected.some(p=>p.x+x<-.001||p.x+x>100.001||p.y+y<-.001||p.y+y>100.001)) return d
  const text=d.kind==='text'?{angle:((d.angle||0)+angle)%360,size:Math.max(2,Math.min(12,(d.size||4)*scale))}:{}
  return {...d,...text,points:projected.map(p=>point(p.x+x,p.y+y))}
}
// 只简化新笔迹，保留急转、首尾和旧版折线。
export function simplify(points:P[]) {
  const out:P[]=[]
  for(const p of points){
    const a=out.at(-2), b=out.at(-1)
    if(a&&b&&distance(a,p)>=Math.max(distance(a,b),distance(b,p)) &&
      Math.abs((b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x))<.12*distance(a,p)) out.pop()
    out.push(p)
  }
  return out
}
export const validPoint=(p:P)=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.x<=100&&p.y>=0&&p.y<=100
export function readDrawing(d:TacticalDrawing,scopes:string[]):TacticalDrawing {
  const k=d.kind
  const s=d.style??defaults(k)
  if(!kinds.includes(k)||!scopes.includes(d.scope)||typeof d.id!=='string'||!d.id||
    !Array.isArray(d.points)||d.points.length>10000||!d.points.every(validPoint)||
    d.points.length<(k==='text'?1:curved(k)||k==='polygon'?3:2)||
    (k==='text'&&(typeof d.text!=='string'||!d.text.trim()||d.text.length>80))||
    !/^#[\da-f]{6}$/i.test(s.color)||!Number.isFinite(s.width)||s.width<1||s.width>12||
    !Number.isFinite(s.opacity)||s.opacity<0||s.opacity>1||!Number.isFinite(d.angle??0)||
    !Number.isFinite(d.size??4)||(d.size??4)>12||(d.size??4)<2) throw Error('图形格式错误')
  return {id:d.id,kind:k,scope:d.scope,points:d.points.map(p=>({x:p.x,y:p.y})),layer:layerOf(k),
    style:{color:s.color,width:s.width,opacity:s.opacity,dashed:!!s.dashed,reverse:!!s.reverse},
    ...(k==='text'?{text:d.text,size:d.size??4,angle:d.angle??0}:{}),
    ...(typeof d.playerId==='string'?{playerId:d.playerId}:{})}
}
