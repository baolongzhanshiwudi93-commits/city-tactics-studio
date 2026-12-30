import test from 'node:test'
import assert from 'node:assert/strict'
import {defaultContext, SIX_PHASES, buildHomeTactics} from '../src/domain/matchContext.ts'
import {captureFrame,phaseSequence,frameAt,interpolatePhase} from '../src/domain/phaseSequence.ts'
import {emptyUi,projection,restoreDocument} from '../src/domain/workbench.ts'
import {sharePayload} from '../src/domain/share.ts'
import {simulateMatch,defaultTactics} from '../src/domain/simulation.ts'

test('关键帧可重复阶段、独立编排球路和球员路线，不改变六阶段比赛输入',()=>{
  const ctx=defaultContext()
  ctx.boardUi=emptyUi()
  const input=buildHomeTactics(ctx,defaultTactics('曼城'))
  const id=ctx.homeSquad[0].id
  const a=captureFrame(ctx,'PROGRESSION'),b=captureFrame(ctx,'PROGRESSION')
  a.positions[id]={x:20,y:40};b.positions[id]={x:60,y:40}
  a.ball={x:20,y:40};b.ball={x:60,y:40}
  Object.assign(a,{duration:1.4,flight:'high',label:'斜长传',bends:{[id]:.5,$ball:-1}})
  ctx.boardUi.frames=[a,b,captureFrame(ctx,'BUILD_UP')]
  const copy=restoreDocument(JSON.parse(JSON.stringify(sharePayload(ctx))))
  assert.deepEqual(copy.boardUi.frames,ctx.boardUi.frames)
  const frames=phaseSequence(copy,copy.boardUi.frames)
  assert.equal(frameAt(frames,1.4),1)
  assert.equal(frames[2].start,4.4)
  const mid=interpolatePhase(frames,0,.7)
  assert.deepEqual(mid.positions[mid.phase][1],{x:40,y:50})
  assert.deepEqual(mid.ball,{x:40,y:20})
  assert.deepEqual(interpolatePhase(frames,0,1.4).ball,b.ball)
  assert.deepEqual(copy.boardUi.frames,ctx.boardUi.frames)
  assert.deepEqual(buildHomeTactics(ctx,defaultTactics('曼城')),input)
})

test('导入时拒绝错误帧、重复 ID 和未知球员路线',()=>{
  const ctx=defaultContext()
  ctx.boardUi=emptyUi()
  const f=captureFrame(ctx,'BUILD_UP')
  for(const invalid of [{duration:0},{flight:'bad'},{ball:{x:-5,y:0}},{positions:{}},
    {bends:{unknown:1}},{bends:{$ball:2}},{label:' '},{key:'invalid'}]){
    ctx.boardUi.frames=[{...f,...invalid}]
    assert.throws(()=>restoreDocument(sharePayload(ctx)),/不兼容/)
  }
  ctx.boardUi.frames=[f,f]
  assert.throws(()=>restoreDocument(sharePayload(ctx)),/不兼容/)
})

test('整套方案保存六个球位和站位，演示不修改文档',()=>{
  const ctx=defaultContext()
  ctx.boardUi=emptyUi()
  ctx.boardUi.planName='边路推进'
  SIX_PHASES.forEach(({key},i)=>{
    ctx.boardUi.phaseBalls[key]={x:10+i*12,y:75-i*10}
    ctx.sixPhaseTactics[key].positions['home-2']={x:20+i*8,y:70}
  })
  const copy=restoreDocument(JSON.parse(JSON.stringify(sharePayload(ctx))))
  const snapshot=JSON.stringify(copy)
  const frames=phaseSequence(copy)
  assert.equal(copy.boardUi.planName,'边路推进')
  frames.forEach((f,i)=>{
    assert.equal(frameAt(frames,f.start),i)
    const b=interpolatePhase(frames,i,f.start)
    assert.deepEqual(b.ball,ctx.boardUi.phaseBalls[f.key])
    assert.deepEqual(b.positions[b.phase][3],ctx.sixPhaseTactics[f.key].positions['home-2'])
    if(i<5){
      const m=interpolatePhase(frames,i,f.start+(1+f.duration)/2)
      assert.ok(Math.abs(m.ball.x-(16+12*i))<1e-6)
      assert.ok(Math.abs(m.positions[m.phase][3].x-(24+8*i))<1e-6)
    }
  })
  assert.equal(JSON.stringify(copy),snapshot)
  delete ctx.boardUi.phaseBalls
  ctx.boardUi.ball={x:37,y:31}
  assert.deepEqual(projection(restoreDocument(sharePayload(ctx))).ball,{x:37,y:31})
})

test('从任何编辑阶段启动均使用全套方案，非当前阶段修改也影响比赛',()=>{
  const ctx=defaultContext()
  const run=(record=false)=>simulateMatch(buildHomeTactics(ctx,defaultTactics('曼城')),defaultTactics('对手'),934,undefined,record)
  const first=run(true)
  const phases=new Set(first.timeline.map(e=>e.team===0?e.attPhase:e.defPhase))
  for(const {key} of SIX_PHASES){
    assert.ok(phases.has(key),key)
    ctx.activePhase=key
    assert.deepEqual(run(),{...first,timeline:[]})
  }
  ctx.sixPhaseTactics.BUILD_UP.params.tempo=0
  ctx.sixPhaseTactics.BUILD_UP.positions['home-2']={x:40,y:60}
  assert.notDeepEqual(run(),{...first,timeline:[]})
})
