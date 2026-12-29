// 用两种数据源的位置标签验证反复切阵、换人和草稿导入。
import test from 'node:test'
import assert from 'node:assert/strict'
import { assign, moveBall, newBoard, phasePoints, referenceBoard, replacePlayer, shapes, simulation, validateBoard } from '../src/domain/tactics.ts'
import { phases, presets } from '../src/types.ts'

function squad(predicted = false) {
  const roles = predicted
    ? ['门将','左后卫','左中卫','右中卫','右后卫','左后腰','右后腰','左前卫','前腰','右前卫','中锋']
    : ['G','LB','CD-L','CD-R','RB','LM','RM','AM-L','AM','AM-R','F']
  const positions = ['GK','DF','DF','DF','DF','MF','MF','FW','MF','FW','FW','GK','FW']
  return { formation: '4-2-3-1', entries: positions.map((position,i) => ({
    player: { id:i+1, external_id:String(i+1), position }, role:roles[i] || 'SUB', is_starter:i<11,
    x:i<11 ? 50 : null, y:i<11 ? 90-i*7 : null,
  })) }
}

test('媒体阵容和自己修改的阵容相互隔离',()=>{
  const input=squad(), copy=structuredClone(input)
  const report={formation:'4-2-3-1',xi:['12','2','3','4','5','6','7','8','9','10','13']}
  const ref=referenceBoard(input,report)
  const personal=validateBoard(structuredClone(ref),input)
  assert.equal(personal.xi.at(-1).player.id,13)
  personal.positions.build[13].x=1
  assert.notEqual(ref.positions.build[13].x,1)
  assert.deepEqual(input,copy)
  assert.throws(()=>referenceBoard(input,{...report,xi:report.xi.slice(1)}))
})

test('旧草稿兼容，随球联动可逆，换人后仍保留原始站位',()=>{
  const input=squad(), old=newBoard(input)
  delete old.motion;delete old.anchors
  const board=validateBoard(old,input), before=structuredClone(board.positions)
  const start=board.ball
  board.motion.opponent=true
  moveBall(board,{x:85,y:18})
  assert.notDeepEqual(before,board.positions)
  assert.equal(simulation(board).opponents.length,11)
  const swapped=replacePlayer(board,11,13)
  moveBall(swapped,start)
  assert.deepEqual(replacePlayer(swapped,13,11).positions,before)
})

for (const predicted of [false,true]) {
  test(`${predicted?'预测':'正式'}阵容反复切阵，门将、中卫与中锋不串线`, () => {
    let {xi} = newBoard(squad(predicted))
    for (const shape of [...shapes, '4-2-3-1']) {
      xi = assign(xi, shape)
      assert.equal(new Set(xi.map(p => p.grid)).size,11)
      assert.equal(xi[0].role,'GK')
      assert.equal(xi[10].role,'ST')
      for (const cb of xi.slice(2,4)) assert.equal(cb.role,'CB')
      for (const phase of phases) for (const preset of presets) for (const width of [40,60,80]) {
        const points = phasePoints(xi, phase.id, preset.id, width)
        assert.equal(new Set(Object.values(points).map(p => `${p.x}:${p.y}`)).size,11)
        for (const id of [3,4]) {
          assert.ok(points[1].y > points[id].y && points[id].y > points[11].y)
        }
      }
    }
  })
}

test('四阶段旧稿升级只补缺失的两个阶段', () => {
  const input=squad(), old=newBoard(input)
  assert.equal(new Set(shapes).size,18)
  for(const key of ['attack','press']){
    delete old.positions[key]
    delete old.settings[key]
  }
  old.positions.build[2]={x:17,y:66}
  const before=structuredClone(old.positions)
  const upgraded=validateBoard(old,input)
  assert.equal(Object.keys(upgraded.positions).length,6)
  for(const key of Object.keys(before)) assert.deepEqual(upgraded.positions[key],before[key])
  for(const key of ['attack','press']) assert.equal(Object.keys(upgraded.positions[key]).length,11)
})

test('换人一次完成，保留六阶段位置，换回后仍可导入', () => {
  const input = squad()
  const board = newBoard(input)
  board.positions.defend[11] = {x:27,y:56}
  assert.throws(() => replacePlayer(board,1,13),/门将/)
  assert.throws(() => replacePlayer(board,11,12),/门将/)
  const next = replacePlayer(board,11,13)
  assert.equal(next.xi.length,11)
  assert.equal(next.bench.length,2)
  for (const {id} of phases) {
    assert.deepEqual(next.positions[id][13],board.positions[id][11])
    assert.ok(!(11 in next.positions[id]))
  }
  const saved = validateBoard(JSON.parse(JSON.stringify(next)),input)
  assert.deepEqual(replacePlayer(saved,13,11).positions,board.positions)
  assert.equal(board.xi[10].player.id,11)
})

test('草稿拒绝重复球员、无效位置和双门将，丢弃未知阶段', () => {
  const input = squad()
  const board = newBoard(input)
  board.positions.unknown = {}
  assert.deepEqual(Object.keys(validateBoard(board,input).positions),phases.map(p => p.id))
  const bad = structuredClone(board)
  bad.positions.build[2].x = 101
  assert.throws(() => validateBoard(bad,input),/坐标/)
  board.bench[0] = board.xi[0]
  assert.throws(() => validateBoard(board,input),/名单/)
  const two = replacePlayer(newBoard(input),1,12)
  ;[two.xi[1],two.bench[0]] = [two.bench[0],two.xi[1]]
  for (const positions of Object.values(two.positions)) positions[1] = positions[2]
  assert.throws(() => validateBoard(two,input),/门将/)
})
