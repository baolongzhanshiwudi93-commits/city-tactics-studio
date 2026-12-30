// 输出独立矢量文件，头像仅嵌入本站资源。PNG 与 SVG 共用同一渲染结果。
import { renderObject } from './fabricPitch'
import type { TacticalDrawing } from './drawing'
import type { MatchContextState, PitchPos } from './matchContext'
import type { Board } from '../types'
export function download(blob:Blob,ext:string){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(blob);a.download=`City-Tactics.${ext}`;a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
function escape(text:string){
  const el=document.createElement('span')
  el.textContent=text
  return el.innerHTML
}
async function embed(src?:string){
  if(!src||new URL(src,location.href).origin!==location.origin)return ''
  const response=await fetch(src)
  if(!response.ok)return ''
  const blob=await response.blob()
  if(!blob.type.startsWith('image/'))return ''
  return new Promise<string>((resolve)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>resolve('')
    reader.readAsDataURL(blob)
  })
}
export async function exportPitch(ctx:MatchContextState,b:Board,items:TacticalDrawing[],opponents:PitchPos[],
  rivals:{number:number|null}[],format:'svg'|'png'){
  const ink=(area:boolean)=>items.filter(d=>(d.layer==='zone')===area)
    .flatMap(d=>renderObject(d,900,1200).objects.map(o=>o.toSVG())).join('')
  const home=ctx.homeSquad.map((p,i)=>({...p,...b.positions[b.phase][i+1]}))
  const xs=home.filter(p=>p.position!=='GK').map(p=>p.x*9),ys=home.filter(p=>p.position!=='GK').map(p=>p.y*12)
  const dist=(p:PitchPos)=>Math.hypot(p.x-b.ball.x,p.y-b.ball.y)
  const routes=home.filter(p=>dist(p)>3).sort((a,c)=>dist(a)-dist(c)).slice(0,4)
  const players=await Promise.all(home.map(async(p,i)=>{
    const src=await embed(p.photo).catch(()=>'')
    return `<g transform="translate(${p.x*9} ${p.y*12})">
      <clipPath id="p${i}"><circle r="39"/></clipPath><circle r="41" fill="#76b9e9" stroke="white" stroke-width="4"/>
      ${src?`<image href="${src}" x="-39" y="-39" width="78" height="78" clip-path="url(#p${i})"/>`:''}
      <circle cx="32" cy="24" r="18" fill="#10263d"/><text x="32" y="31">${Number(p.number)||''}</text>
      <text y="65" stroke="#091e29" stroke-width="6" paint-order="stroke">${escape(p.name)}</text></g>`
  }))
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200" font-family="sans-serif" font-size="21" font-weight="bold" text-anchor="middle" fill="white">
    <defs><pattern id="grass" width="900" height="200" patternUnits="userSpaceOnUse"><rect width="900" height="200" fill="#176348"/><rect width="900" height="100" fill="#1d7254"/></pattern>
    <g id="end"><path d="M202 36v177h496V36M338 36v59h224V36M391 36V13h118v23M370 213q80 115 160 0"/><circle cx="450" cy="158" r="4"/></g></defs>
    <rect width="900" height="1200" fill="url(#grass)"/>
    <g stroke="#d3f2dc" stroke-opacity=".65" stroke-width="3" fill="none">
    <rect x="31" y="36" width="838" height="1128"/><path d="M31 600h838"/><circle cx="450" cy="600" r="80"/>
    <use href="#end"/><use href="#end" transform="rotate(180 450 600)"/></g>
    ${ink(true)}
    ${b.layers.lanes?'<path stroke="#88dfff" stroke-opacity=".25" stroke-width="180" d="M270 0v1200M630 0v1200"/>':''}
    ${b.layers.block?`<rect x="${Math.min(...xs)}" y="${Math.min(...ys)}" width="${Math.max(...xs)-Math.min(...xs)}" height="${Math.max(...ys)-Math.min(...ys)}" fill="#5ac0ff30" stroke="#99dcff" stroke-width="3" stroke-dasharray="9 6"/>`:''}
    ${b.layers.routes?routes.map(p=>`<line x1="${b.ball.x*9}" y1="${b.ball.y*12}" x2="${p.x*9}" y2="${p.y*12}" stroke="#ffdb72" stroke-width="4" stroke-dasharray="12 10"/>`).join(''):''}
    ${ink(false)}
    ${opponents.map((p,i)=>`<g transform="translate(${p.x*9} ${p.y*12})"><circle r="26" fill="#ad4949" stroke="white"/><text y="7">${Number(rivals[i]?.number)||''}</text></g>`).join('')}
    ${players.join('')}<g transform="translate(${b.ball.x*9} ${b.ball.y*12})"><circle r="17" stroke="black"/><circle r="7" fill="#192538"/></g>
    </svg>`
  const blob=new Blob([svg],{type:'image/svg+xml;charset=utf-8'})
  if(format==='svg')return download(blob,format)
  const img=new Image()
  img.src=URL.createObjectURL(blob)
  try{
    await img.decode()
    const cv=document.createElement('canvas');cv.width=1800;cv.height=2400
    cv.getContext('2d')!.drawImage(img,0,0,cv.width,cv.height)
    cv.toBlob(png=>{if(png)download(png,'png')})
  }finally{URL.revokeObjectURL(img.src)}
}
