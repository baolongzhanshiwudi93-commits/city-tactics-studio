# City Tactics Studio | Phase 0

2026-12-30，`origin/main` cb921876ab817a82d5cc9597d5295627283c9994，隔离分支 `feature/pro-tactical-workbench`。本机旧发布目录 222cc19 不作基线。

## 运行边界与兼容清单

1. `frontend/src/components/TacticsPitch.vue` 在竖场上用 DOM 按钮、指针捕获和方向键操作，用 CSS/SVG 显示分析图层。位置是百分比，己方门将在下。`WorkbenchView.vue` 叠加独立画布及第二组控件，深监听预测 store 写入 MatchContext，造成状态竞争。仅工作台引入独立编辑会话。
2. 旧 `Drawing` 为 pass/run 折线，只有 id、scope、points、kind，无对象选择和样式；迁移保留折点与 ID，新增对象只保存业务几何。
3. `domain/matchContext.ts` 的 `BOARD_PHASE_MAP` 是唯一映射：build/possession/attack/press/defend/transition 分别对应 BUILD_UP/PROGRESSION/FINAL_THIRD/TRANSITION_DEFENSE/OOP_LOW/TRANSITION_ATTACK。旧 lineup 单独保留。
4. `stores/studio.ts` 有 60 步历史，拖动结束提交。工作台原有独立操作未统一；新历史需包含绘图、换人、阶段和参数，不含播放帧。
5. `city-personal-v1:<source>:<external_id>`、`city-vue-board-v1:<id>` 和 presets 属于预测；`city-match-context-v1` 属于工作台，排除 timeline 和调试信息。只复制预测，迁移先备份，分享只读入临时会话。保留球队管理、球员卡、赛前预测、经典与近期回顾。
6. `types.ts` Board 含 formation/xi/bench/phase/positions/ball/motion/anchors/layers/settings。MatchContext 另有双方信息、属性、阶段参数、绘图、计划与种子。DRF `BoardSerializer` 仅接受 schema_version=1，`BoardViewSet` 按 owner/squad 隔离，`/api/tactics-boards/` 上限 200000 字节。v2 应显式选择，沿用 JSONField，无需数据库迁移。
7. `StudioView`、`LabView`、`ReplaysView` 涉及旧页面及 `strategy.html`、`data-feed`；保留 `#board=` 与 `#match=`，不访问父页面私有 DOM。`vercel.json` 和 `DEPLOY.md`：sin1，Vue/Vite 前端及 Django 服务，`/api/*`、`/live/` 进后端，其他由前端及 SPA fallback 处理。邻居 `city-studio/release.cjs` 仅用于旧静态发布，不是本站入口。
8. `domain/simulation.ts` 为有种子 Agent 模拟，回合播放与分支不是历史追踪。现有对手阵型固定和界面选择不一致；极端比分样本留待 Phase 2 校准。`review.ts` 为规则分析。
9. `backend/football/{models,views,serializers,services}`、`config/settings.py`：ESPN 同步比赛、阵容及事件，数据库快照与数据源更新时间决定可用性。射门坐标不能推断 22 人轨迹；CA 和推荐阵容不等于官方首发。保留现有同步及同域会话。
10. 新依赖只选 [fabric](https://github.com/fabricjs/fabric.js) 7.4.0，ce64f450bad811750cb5a75aa749fc1502c644be，MIT，使用浏览器入口和内置 TS 类型。`@fabricjs/browser` 本次核对为 beta，不采用。仅工作台按需加载。
11. 发布须保留 Fabric 完整版权及 MIT 文本，记录修改。下表项目仅研究，不分发代码、数据或素材，未核授权前禁止复制。
12. 主要风险：旧 ID 及四阶段存档、导入不可信结构、云端跨版本列表、超限丢失、分享误写、指针取消、触屏滚动、导出头像跨域、响应式偏移。以显式适配、限量校验、业务坐标重绘及隔离浏览器验证；不改生产配置。

| 参考来源 | 边界 |
|---|---|
| [DrawTactics](https://github.com/Nimsalcade/mydrawtactics) | README 标 MIT，旧 Fabric 5.3.0 与视频 canvas 分离；不移植 API |
| [evjester](https://github.com/evjester/tactical-board) | README 标 MIT，研究关键帧和快捷键，不引入 React/Konva/Zustand |
| [tacticalboard](https://github.com/tacticalboard/tacticalboard) / [PabloCorso](https://github.com/PabloCorso/tactical-board) | MIT，参考触摸与文档/渲染分离，不引入 Vue CLI 或 React UI |
| [StatsBomb](https://github.com/statsbomb/open-data) | 2015/16 英超曼城 38 场候选，不等于完整 360；使用前复核许可、署名、标志及商业限制 |
| [mplsoccer](https://github.com/andrewRowlinson/mplsoccer) / [openfootball](https://github.com/openfootball/football.json) | MIT 离线图表候选 / 公共领域赛程候选；均不替换 ESPN |

## 基线

隔离 Edge 访问 https://city-tactics-studio.vercel.app/workbench ，未读取私人存档。截图 `.local/audit/before-{1440,390}.png`。1440x900 场地 828x702，顶部 296.5；390x844 场地 358x592.8，顶部 327.5。两者首屏均放不下球场。替补席在长页面下方，阶段、阵型重复，模拟出现过 19:1。

`npm test` 55/55，`npm run build` 通过。Django `config.test_settings` 隔离库 53 项，1 跳过，1 既有错误 `test_feed_failure_retries_once_and_preserves_data`：`FeedSnapshot.get()` 匹配两条。
