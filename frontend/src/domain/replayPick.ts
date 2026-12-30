// 近期回顾选中逻辑（纯函数，可单测）：无进球比赛也必须能点击卡片选中看详情。
import type { Goal, ReplayMatch } from '../types'
export const isGoalEvent=(e:Goal)=>!e.shootout&&(e.scoringPlay||e.type==='own-goal'||/^goal(?:-|$)/.test(e.type))
export const matchGoalsOf=(m:ReplayMatch)=>m.events.filter(isGoalEvent)
// 点击比赛卡片的选中结果：无进球时 goal 为空、clip 落到“有球”站位，详情区照常显示媒体评论/球员数据。
export const matchPick=(m:ReplayMatch)=>{const g=matchGoalsOf(m);return {goal:g[0],clip:g.length?0:'in' as const}}
export const noGoalText=(m:ReplayMatch)=>m.city_score||m.opponent_score?'暂无进球详情':'本场无进球'
