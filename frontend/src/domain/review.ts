// 战术锐评：纯前端规则引擎，无 AI、结果确定。坐标 x 横向 0-100，y 越大越靠本方球门。
export interface ReviewPlayer { role: string; x: number; y: number }
export interface ReviewDimension { name: string; delta: number; note: string }
export interface Review { strengths: string[]; risks: string[]; verdict: string; score: number; dimensions: ReviewDimension[] }

const isGk = (p: ReviewPlayer) => /门将|^(G|GK)$/.test(p.role.trim().toUpperCase())
const isFb = (p: ReviewPlayer) => /边后卫|左后卫|右后卫|翼卫|LB|RB|LWB|RWB/.test(p.role)
// ESPN 角色码把 4-2-3-1 双后腰标成 LM/RM（y≈57、中路），只认 DM/后腰会误判“没有后腰”。
// 显式后腰角色直接算；LM/RM/CM 等中场码落在中卫身前屏障区（y≥50 且中路）也算后腰。
// 4-4-2 的 CM 站位 y≈47，不进屏障区，仍判无专职后腰。
const isDm = (p: ReviewPlayer) => /后腰|防守型中场|^(DM|CDM|LDM|RDM)$/.test(p.role.trim().toUpperCase())
  || (/^(LM|RM|CM|LCM|RCM|MF|M)$/.test(p.role.trim().toUpperCase()) && p.y >= 50 && Math.abs(p.x - 50) <= 28)
const isFw = (p: ReviewPlayer) => /中锋|前锋|边锋|^(F|CF|ST|LW|RW|LF|RF)$/.test(p.role.trim().toUpperCase())
const isMid = (p: ReviewPlayer) => /中场|前腰|后腰|^(MF|M|AM|DM|CDM|CM|LM|RM|LAM|RAM)$/.test(p.role.trim().toUpperCase())

export function reviewTactics(players: ReviewPlayer[], formation = ''): Review {
  const outfield = players.filter(p => !isGk(p))
  const gk = players.find(isGk)
  const strengths: string[] = [], risks: string[] = []
  let score = 60
  const dimensions: ReviewDimension[] = [{ name: '基准分', delta: 60, note: '所有阵型从 60 分起评' }]
  const hit = (name: string, delta: number, note: string) => { dimensions.push({ name, delta, note }); score += delta }
  const wide = outfield.filter(p => Math.abs(p.x - 50) > 29)
  const wideLeft = wide.some(p => p.x < 50), wideRight = wide.some(p => p.x > 50)
  if (wide.length >= 4 && wideLeft && wideRight) { strengths.push(`${wide.length} 人拉开到两边，宽度拉满，对手防线被横向扯开，弱侧转移有文章可做`); hit('边路宽度', 8, '两边拉开人数') }
  else if (wide.length <= 2) { risks.push('边路几乎没人，宽度不足，对手可以放心把中路塞满，你的进攻只剩硬凿一条路'); hit('边路宽度', -8, '两边拉开人数') }
  else if (!wideLeft || !wideRight) { risks.push(`${wideLeft ? '右' : '左'}路没人拉开宽度，进攻会不自觉往一边挤，对手封堵起来太容易`); hit('边路宽度', -5, '单侧宽度缺失') }

  const depth = outfield.length ? Math.max(...outfield.map(p => p.y)) - Math.min(...outfield.map(p => p.y)) : 0
  if (depth >= 55) { strengths.push('纵深层次拉得开，前中后三线有梯度，出球和压迫都有落点'); hit('纵深层次', 5, '前中后三线梯度') }
  else if (depth < 38) { risks.push('全队挤在一条横带里，纵深太扁，一脚直塞就能打穿，或者一脚长传就全员回追'); hit('纵深层次', -7, '前中后三线梯度') }

  const dms = players.filter(isDm)
  if (dms.length >= 2) { strengths.push('双后腰坐镇，中卫身前有屏障，对手前腰想在肋部舒服接球先过这两关'); hit('后腰保护', 6, '中卫身前屏障') }
  else if (dms.length === 1) { risks.push('单后腰一个人扫荡中路，边路一被打穿他就得横移补位，中路立刻门户大开'); hit('后腰保护', -4, '中卫身前屏障') }
  else { risks.push('没有后腰，中卫身前是开阔地，对手反击直打肋部会像逛自家花园'); hit('后腰保护', -9, '中卫身前屏障') }

  const backs = outfield.filter(p => p.y > 62)
  const lineY = backs.length ? Math.min(...backs.map(p => p.y)) : 70
  if (lineY < 52 && gk && gk.y > 88) { risks.push('防线压得高、门将却站得深，身后那片空当够对手前锋开派对，直塞一打一个准'); hit('防线与门将', -8, '防线高度与门将站位') }
  else if (lineY < 52) { strengths.push('高位防线配门将出击范围，压缩空间逼对手只能起高球'); hit('防线与门将', 4, '防线高度与门将站位') }
  if (backs.length >= 5) { strengths.push(`后场留守 ${backs.length} 人，防反击人数够，丢球不至于被一打一个准`); hit('防反击人数', 4, '进攻时后场留守') }
  else if (backs.length <= 3) { risks.push(`进攻时身后只留 ${backs.length} 人，一旦被断球，对手反击就是高速公路`); hit('防反击人数', -7, '进攻时后场留守') }

  const halfSpaces = outfield.filter(p => p.y < 55 && Math.abs(p.x - 50) >= 12 && Math.abs(p.x - 50) <= 30)
  if (halfSpaces.length >= 3) { strengths.push(`肋部站了 ${halfSpaces.length} 人，半空间接应层次好，边后卫和中卫之间全是选择题`); hit('肋部站位', 6, '半空间接应人数') }
  else if (!halfSpaces.length) { risks.push('肋部没人，进攻只能走边线或硬打中路，对手防线站着就能猜到下一步'); hit('肋部站位', -5, '半空间接应人数') }

  const fws = players.filter(isFw)
  const isolated = fws.filter(f => !outfield.some(p => p !== f && Math.hypot(p.x - f.x, p.y - f.y) < 24))
  if (isolated.length && fws.length) { risks.push('前锋身边没接应，孤零零杵在前面，长传找他等于把球权打包送人'); hit('锋线接应', -6, '前锋身边支援') }
  else if (fws.length >= 2) { strengths.push('锋线有人互相接应，做墙和前插能打出配合，不用一个人扛整条防线'); hit('锋线接应', 4, '前锋身边支援') }

  const advancedFb = players.filter(p => isFb(p) && p.y < 45)
  if (advancedFb.length >= 2) { risks.push('两名边后卫同时压过半场，身后两条走廊全空，对手边锋反击时能跑出百米成绩'); hit('边后卫压上', -7, '压过半场人数') }
  else if (advancedFb.length === 1) { strengths.push('单侧边后卫压上提供宽度，另一侧留守，攻守平衡拿捏得不错'); hit('边后卫压上', 3, '压过半场人数') }

  const mids = players.filter(isMid).length
  if (mids >= 5) { strengths.push(`中场堆了 ${mids} 人，人数优势明显，控球和二点球都占便宜`); hit('中场人数', 5, '中场堆积人数') }
  else if (mids <= 2) { risks.push(`中场只有 ${mids} 人，对手三中场一围，球根本过不了半场`); hit('中场人数', -8, '中场堆积人数') }

  const weakSide = wideLeft && wideRight && outfield.filter(p => p.x < 35).length >= 2 && outfield.filter(p => p.x > 65).length >= 2
  if (weakSide) { strengths.push('强弱侧都有人埋伏，大范围转移一打，弱侧就是一对一甚至一对零'); hit('强弱侧', 4, '弱侧埋伏与转移') }

  score = Math.max(5, Math.min(98, score))
  if (!strengths.length) strengths.push('阵型均衡，没有明显短板，靠执行力取胜')
  if (!risks.length) risks.push('暂时挑不出明显隐患，注意体能分配与换人时机')
  const verdict = score >= 80 ? `这套${formation ? formation + ' ' : ''}有东西，结构完整，对手教练赛前得掉几根头发。`
    : score >= 65 ? '能打，但隐患摆在明面上，对手针对性布置就能让你难受一阵。'
    : score >= 50 ? '想法不少，漏洞也不少，属于进球靠灵光、丢球靠必然的类型。'
    : '这阵型建议先别上正式比赛，训练场上自己人看了都想反击。'
  return { strengths: strengths.slice(0, 4), risks: risks.slice(0, 4), verdict, score, dimensions }
}
