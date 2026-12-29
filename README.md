# 曼彻斯特城足球智能战术板 · City Tactics Studio

Manchester City intelligent football tactics board — 赛前预测、自由推演、六阶段战术、比赛回放与球队管理。

阶段 4：`frontend` 是 Vue 3、Vite、TypeScript、Pinia、Vue Router 战术工作台，
`backend` 是 Django 5.2、DRF、MySQL 8 服务。
现有静态战术板和发布任务仍由相邻的 `city-studio` 维护。

## Windows 本地启动

使用两个 PowerShell 窗口，都从 `city-platform` 开始。需要 Python 3.13、uv、
Node.js 22.12+、npm，以及能通过 `mysqld.exe` 启动的 MySQL 8。

**窗口 1：数据库与后端**

```powershell
cd backend
uv sync --locked --python 3.13
.\start-db.ps1
uv run --locked python manage.py migrate
uv run --locked python manage.py runserver 127.0.0.1:8000
```

首次运行脚本会在 `%LOCALAPPDATA%\CityTacticsStudio\mysql` 初始化独立数据库，
仅监听 `127.0.0.1:13306`，并生成 `backend/.env`。不安装系统服务。
仅用于本机开发；请保留 `.env`，不要上传它、数据库目录或日志。
若当前终端禁止运行本地脚本，可在确认脚本内容后用
`powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\start-db.ps1` 单次执行。

**窗口 2：前端**

```powershell
cd frontend
npm ci
npm run dev
```

打开 [战术工作台](http://127.0.0.1:5173/) 或 [进球回放](http://127.0.0.1:5173/replays)。
正式和预测阵容按名单分别保存本机草稿，跨设备可导出 JSON 后在相同名单下导入。
回放按进球记录中的射门起止点绘制，缺少坐标时只展示事件。
[服务状态](http://127.0.0.1:5173/status) 三项均为「正常」即连通。
若 `frontend/.env.development.local` 指定了 `CITY_API_PROXY_TARGET=http://127.0.0.1:8002`，
在 `backend` 中用 `powershell -NoProfile -File .\start-studio.ps1` 替代上面的 runserver 命令。
此本机启动方式开放注册，健康检查也使用 8002。普通启动默认关闭注册，可在后端环境设置 `CITY_ALLOW_SIGNUP=true`。
[后端检查](http://127.0.0.1:8000/api/health/) 应返回 `{"database":true}`。
本机地址只对这台电脑可用。前后端分别按 `Ctrl+C` 停止，MySQL 独立运行。
重启电脑后按上述顺序启动，可跳过 `uv sync`、`npm ci` 和未变化的迁移。

## 自有数据库与配置

已有 MySQL 8 时，跳过 `start-db.ps1`。准备独立的 `utf8mb4` 数据库与仅有该库权限的用户，
将 `backend/.env.example` 作为 `backend/.env` 的模板，填写随机 `DJANGO_SECRET_KEY`、
数据库地址、端口、库名和账号密码。系统环境变量优先于 `.env`。

- 接口不可达：检查 `8000` 端口和 `CORS_ALLOWED_ORIGINS`，来源必须含协议与端口，末尾不加斜杠。
- 数据库不可用：检查实例、端口及 `MYSQL_*` 设置。接口返回 503 时，恢复数据库后点击「重新检测」。
- 自定义接口：在 `frontend/.env.local` 设置 `VITE_API_BASE_URL`（包含 `/api`），重启 Vite。构建默认同源 `/api`。前端变量不可存放密钥。

## 阵容与示例数据

在 `backend` 目录执行。数据库迁移只建表，示例导入是可选操作。

```powershell
uv run --locked python manage.py migrate
uv run --locked python manage.py seed_demo --dry-run
```

`--dry-run` 完整执行后回滚。去掉该参数可保留虚构比赛、4-2-3-1 模板、
11 名首发、2 名替补及 1 名停赛球员。重复导入不会新增副本，示例来源为 `demo`，
不创建用户或战术板。接入真实数据时应排除 `demo` 来源。

`Match` 比分按曼城、对手保存。`Squad` 按比赛、球队、预测或正式名单、版本号区分。
`SquadPlayer` 保留当场号码、角色和站位；坐标按本队视角使用 0 到 100，替补不占位置。
写入 `Formation` 前使用 `full_clean()` 校验 11 个站位。`TacticsBoard` 归用户所有，
删除关联阵容时仅解除关联，推演 JSON 仍保留。

## 赛事同步

在 `backend` 目录执行。先运行 `uv run --locked python manage.py migrate`。

```powershell
uv run --locked python manage.py sync_football --source espn --dry-run
uv run --locked python manage.py sync_football --source espn
uv run --locked python manage.py sync_football --due
```

- `studio` 只读相邻 `city-studio/forecast.json` 和 `results.json`（可用 `STUDIO_DATA_DIR` 指定目录）。文件更新后同步双方阵容，不抓取新闻，不改写网页。预测和赛果分开保存。
- `api-football` 需要在本机 `backend/.env` **追加** `API_FOOTBALL_KEY=你的密钥`，不要覆盖已有配置。曼城默认编号为 `50`。从 [API-Sports](https://dashboard.api-football.com/) 获取密钥，确认套餐覆盖当前赛季、最近/下一场、首发与伤停。不得放进前端或提交到仓库。
- 默认同步 `studio` 和 `espn`，无需充值、AI 搜索或浏览器。即使配置了密钥，也只在明确指定 `--source api-football` 时访问付费源。`--dry-run` 会联网，验证后回滚。
- ESPN 每日读取曼城名单、赛程和赛果，优先补最近完赛，再补两周内缺失的详情，每轮最多两场。完整首发按角色推算站位，未公布时不生成首发。射门坐标只代表事件点，不能还原完整跑动。评分、伤停和中文名可能缺失。公开接口可能延迟或变化。
- 比赛与球员按来源和外部 ID 独立保存，不按姓名合并。展示时以 ESPN 赛程为主，静态站保留中文预测和本地回放，两个列表不可直接相加。
- 每个来源独立提交，异常回滚该批写入，保留最近成功数据。首发尚未公布时不创建空阵容。`SyncState` 保存各来源的成功时间、下次检查时间和最近错误类型。`skip` 表示未到时间且文件未变。

### Windows 计划任务

仅适用于上面的本机 MySQL 实例。新电脑首次安装时在 `backend` 运行
`powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install-sync-task.ps1`。旧版任务运行此脚本可原地更新。
本机每天北京时间 08:00 运行一次 `--due`，比赛日不加查。需要开机、联网且用户已登录。
已启用错过后补跑；网络失败保留此前数据，下一轮再检查。日志位于 `%LOCALAPPDATA%\CityTacticsStudio\football-sync.log`。

```powershell
$task = 'City Tactics Studio - Football Data Sync'
Get-ScheduledTaskInfo -TaskName $task
Disable-ScheduledTask -TaskName $task
Enable-ScheduledTask -TaskName $task
```

上面后三行依次为查看、暂停、恢复，按需单独执行。此任务不发布到 Netlify，也不替换静态站维护任务。

## 后端接口

启动新版后端后访问下列路径。若旧服务使用 `--noreload`，需重启该服务才能加载新增路由。
个人战术板以外的接口无需登录，只读本机数据库，不会触发外部同步。

| 请求 | 返回内容 |
| --- | --- |
| `GET /api/squad/current/` | 曼城最近的正式阵容，含比赛、阵型、首发及替补 `entries`，另附 `last_success` 和 `sync_failed` |
| `GET /api/squad/current/?kind=predicted` | 最近一场未开赛的预测阵容；不存在时返回 404，不以正式名单替代 |
| `GET /api/players/` | 一队名单，支持 `search` 按中英文姓名查询、`position=GK/DF/MF/FW/UN` 任选一项 |
| `GET /api/injuries/` | 一队当前有效的伤停记录，`coverage_confirmed=false` 表示来源不保证完整 |
| `GET /api/matches/?status=finished` | ESPN 已结束比赛及事件；`/api/matches/<id>/` 返回单场数据 |
| `GET /api/tactics-boards/` | 当前账号的战术板；追加 `<id>/` 查看单份记录 |
| `GET /api/account/` | 登录状态、注册开关和表单令牌，POST 支持 `register`、`login`、`logout` |
| `DELETE /api/tactics-boards/<id>/` | 删除自己的单份战术；列表可按 `?squad=<id>` 筛选 |
| `POST /api/tactics-boards/` | 保存 `{"title":"左路推进","data":{"frames":[]}}`，可附 `squad` 阵容 ID 和 `schema_version:1` |

列表返回 `count`、`next`、`previous`、`results`，参数 `page` 从 1 开始，`page_size` 默认 30、最多 100。
阵容中的 `number` 为比赛当日号码，`player.number` 为名单号码；替补的 `grid/x/y` 为空。
个人战术板仅支持已登录的 Django 会话。在同源 `/api-auth/login/` 登录已有账号，
从 `/api/tactics-boards/` 的可浏览表单提交，或使用带会话及 `X-CSRFToken` 的同源请求。
未登录或缺少 CSRF 校验返回 403，读取他人的战术板返回 404。

## 账号战术库

在「我的战术 → 账号」登录，输入名称保存快照。点名称恢复，误操作可撤销。「全部战术」可下载其他比赛的存档。
同一浏览器的本机草稿和账号登录相互独立，退出不会抹掉当前球场和本机草稿。部署步骤见 [DEPLOY.md](DEPLOY.md)。

## 验证

在 `backend` 运行 `uv run --locked python manage.py check --database default` 检查 MySQL 配置。
`uv run --locked python manage.py test --settings=config.test_settings` 使用内存 SQLite 跑回归测试，
不会写入开发库；实际 MySQL 写入可用上面的 `--dry-run` 验证。外部接口测试使用模拟响应，
不能代替密钥和套餐权限的实际验证。
在 `frontend` 运行 `npm test` 检查阵型、换人及草稿，`npm run build` 完成类型检查与构建。
本机前后端运行且有正式、预测名单和带射门坐标的比赛时，可用 `npm run test:browser` 测试桌面和手机尺寸。
需本机 Edge 和 Playwright（可用 `npm install --no-save --package-lock=false playwright` 临时安装），截图在 `frontend/.local/`。
