// 验证业务几何、旧文档迁移和历史，不依赖实际浏览器像素。
import test from 'node:test'
import assert from 'node:assert/strict'
import { defaults, distance, geometry, kinds, layerOf, point, readDrawing, simplify, transform } from '../src/domain/drawing.ts'
import { documentHistory, projection, restoreDocument } from '../src/domain/workbench.ts'
import { defaultContext, SIX_PHASES } from '../src/domain/matchContext.ts'
import { decodeShare, encodeShare, sharePayload } from '../src/domain/share.ts'
import { shapes, simulation, slots } from '../src/domain/tactics.ts'

const old={id:'path-1',kind:'run',scope:'lineup',points:[point(1,4),point(39,45),point(93,98)]}
test('v1 旧折线、ID、属性与六阶段无损迁移，v2 分享往返',async()=>{
  const ctx=defaultContext()
  ctx.drawings=[old]
  const v1={...sharePayload(ctx),v:1}
  const legacy=await decodeShare('p.'+Buffer.from(JSON.stringify(v1)).toString('base64url'))
  const migrated=restoreDocument(legacy)
  assert.deepEqual(migrated.drawings[0],{...old,style:defaults('run'),layer:'route'})
  assert.equal(old.style,undefined)
  const doc=await decodeShare(await encodeShare(migrated))
  assert.equal(doc.v,2)
  assert.deepEqual(restoreDocument(doc),migrated)
  assert.throws(()=>restoreDocument({...doc,v:3}))
  assert.throws(()=>restoreDocument({...doc,drawings:[old,old]}))
  assert.throws(()=>restoreDocument({...doc,drawings:[{...old,points:[{x:200,y:10},point(2,2)]}]}))
})
test('全部工具、坐标边界、等距旋转与笔迹简化',()=>{
  for(const k of kinds){
    const points=k==='polygon'?old.points:geometry(k,point(40,36),point(52,65))
    const d=readDrawing({...old,points,kind:k,text:'压迫'},['lineup'])
    assert.equal(d.layer,layerOf(k))
    const moved=transform(d,103,-52)
    assert.ok(moved.points.every(({x,y})=>x>=0&&x<=100&&y>=0&&y<=100))
    const rotated=transform(d,0,0,1,90)
    assert.ok(Math.abs(distance(...rotated.points)-distance(...points))<.02)
  }
  assert.equal(simplify([point(1,1),point(2,2),point(3,3),point(5,1)]).length,3)
})
test('统一历史限制 60 步，忽略重复记录，分支后清除重做',()=>{
  const h=documentHistory()
  h.reset('0')
  for(let i=1;i<=70;i++){h.record(String(i));h.record(String(i))}
  for(let i=69;i>=10;i--)assert.equal(h.step(false),i)
  assert.equal(h.step(false),undefined)
  assert.equal(h.step(true),11)
  h.record('91')
  assert.equal(h.step(true),undefined)
})
test('对手 18 阵型 × 六阶段使用所选站位，投影不改变原稿',()=>{
  const ctx=restoreDocument(sharePayload(defaultContext()))
  ctx.boardUi.motion.opponent=true
  for(const {key} of SIX_PHASES)for(const s of shapes){
    ctx.activePhase=key;ctx.awayFormation=s;ctx.homeFormation=s
    const b=projection(ctx),before=JSON.stringify(ctx)
    assert.equal(b.xi.length,11)
    assert.deepEqual(simulation(b,s).opponents.map(({x,y})=>[x,y]),slots(s).map(p=>[100-p.x,100-p.y]))
    b.positions[b.phase][2].x=1
    assert.equal(JSON.stringify(ctx),before)
  }
})
