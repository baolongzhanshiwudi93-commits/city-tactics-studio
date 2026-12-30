# 工作台验收记录

基线 `cb92187`；仅 `/workbench` 开放专业编辑。未变更部署配置、数据库结构、数据同步或生产环境。Phase 2 的时间轴、模拟校准及后续视频、历史数据、AI 不在本次范围内。

## 实现

- `views/WorkbenchView.vue`、`workbench.css`、`components/TacticsPitch.vue`：同一竖场，三栏或移动抽屉。用已有匹配算法安排首发及阵型，按所选对手镜像；`WorkbenchSimulation.vue` 提取既有模拟、海报、分支，传入对手站位。`SimulationView.vue` 不再默认换成列表第一队。
- `DrawingTools.vue`、`PitchDrawingLayer.vue`、`domain/{drawing,fabricPitch,exportPitch}.ts`：透明分层画布、矢量路径、控制点及图片导出。仅新增 `fabric@7.4.0`，锁文件固定版本，版权见 `frontend/THIRD_PARTY_NOTICES.md`。仅参考的项目见根目录审计。
- `domain/{matchContext,tactics,workbench,share}.ts`、`stores/matchContext.ts`、`BoardLibrary.vue`：按原始球员 ID 及阶段保存，展示时才建立 Board 投影，保留 60 步。动画事件、Fabric 对象和头像 URL 不进存档。
- `backend/football/{serializers,views,test_api,tests}.py`：版本过滤、负载校验、所有者隔离；评分重试测试只检查 ratings，模拟对手和媒体请求，不修改采集业务。

## 兼容及回滚

1. 先部署兼容双版本的 API，再切换前端。无需 migration、密钥或新增服务。旧客户端默认读取 v1；v2 列表、详情和删除使用 `?schema_version=2`，创建指定 `schema_version: 2`、`data.v: 2`。超过 200000 UTF-8 字节不允许云端保存，可导出完整 JSON。
2. 首次使用 `city-personal-v1:<source>:<external_id>`，兼容 `city-vue-board-v1:<id>`，无可用个人草稿才使用本站推算。独立草稿仍用 `city-match-context-v1`，旧稿先写 `:backup`，具名本机方案用 `:presets`。重新导入可撤销。`#match=` 预览不自动写草稿；`#board=` 保留原入口。链接含战术数据，只分享给预期接收者。
3. 回滚时保留兼容 API。回到旧客户端前先导出 v2 JSON，旧版只识别原布阵和折线，不应使用旧客户端编辑 v2 草稿；需要时再由用户选择原备份。不要清空浏览器存储或覆盖云端记录。

## 验收

`frontend` 下 `npm ci --include=dev`、`npm test`（59 通过）、`npm run build`。`backend` 下 `python manage.py test --settings=config.test_settings`（隔离 SQLite，53 通过，1 跳过）。与基线相比，原评分重试测试的跨源快照问题已消除。

按 `frontend/tests/browser.mjs` 的既有约定提供 Playwright 或 `PLAYWRIGHT_MODULE` 和本地 `STUDIO_URL`，运行 `npm run test:workbench`。独立 Edge 上下文使用公开快照和本地 Django；1440×900、1366×768、390×844、375×812 检查整场可见、球员拖动、曲线及控制点、画布像素、撤销重做、区域、文字、旋转尺寸、刷新和分享预览；桌面另验收 PNG/SVG/JSON 下载与 22 人模拟。两种手机尺寸使用 Chromium 触摸事件模拟，非实体手机。

额外隔离验收：v1 分享及草稿备份、v2 JSON 导入、跨阶段复制和清层、换人继承、对手选择、本机保存、测试账号注册及 Django 存取。预测、经典、近期、球队、模拟、两个高级 iframe 入口可访问。Vercel 双服务路由仅做配置核对，本地 Vite 深链和 Django 接口已验证；真实 Vercel 部署和实体手机仍待确认。

| 视图 | 基线 | 工作台 | 标注 |
|---|---|---|---|
| 桌面 | [1440](before-1440.jpg) | [1440](after-1440.jpg) / [1366](after-1366.jpg) | [曲线与高亮](ink-1440.jpg) |
| 手机 | [390](before-390.jpg) | [390](after-390.jpg) / [375](after-375.jpg) | [触摸绘图](ink-390.jpg) |
