# City Tactics Studio 发布说明

## 个人非商业站：Vercel Hobby + Neon

1. 用个人 GitHub 账号导入此仓库，选择 `main`、根目录 `./`，保留平台系统环境变量。让 `vercel.json` 分别构建 `frontend` 和 `backend`，不要覆盖项目级构建命令。浏览器同域访问 `/api/`，`/live/` 也交给 Django，其他路径由 Vue 处理。无内部服务调用，不配置绑定。
2. 仅在 Production 环境设置机密 `CITY_DATABASE_URL`（Neon Connect 的带 SSL 连接串）和 `DJANGO_SECRET_KEY`（独立生成的长随机值）。不要使用 `VITE_` 前缀。默认允许普通用户注册，可设 `CITY_ALLOW_SIGNUP=false`。预览环境需要独立数据库和密钥。
3. 首次使用新库或增加迁移时，先在可信环境用 `backend/requirements-cloud.txt` 的依赖执行 `python backend/manage.py migrate --noinput`。不要在网页请求时做迁移。部署后检查 `/live/`、`/api/health/`、`/api/squad/current/`、`/replays` 和 `/status`。
4. 在 GitHub Actions 设置仓库机密 `CITY_DATABASE_URL`。`City daily data` 在每小时第 22 分钟检查时间窗口，到期才抓取。北京时间每日 08:00 起，赛前 24 小时、3 小时、75 分钟和 20 分钟，赛后从开球算起 135 分钟，缺详情时 300 分钟再查。调度有延迟，错过的窗口会合并，不能保证开赛前拿到正式首发。手动触发会强制同步 ESPN。查看 `/status` 或 `/api/squad/updates/`，`scheduler` 仅记录自动任务成功时间。
   ESPN 失败时，曼城官网仅为最近一周已知比赛补空比分，匹配不唯一则不写入。此时任务仍报告失败，等待 ESPN 重试补齐双方名单和事件。
5. 同步 ESPN 名单、赛程、完赛事件和正式首发后，重算未来三场预测，不修改用户存档。赛前三天核对两家媒体预测，每周核对 FM 总评与潜力。补充资料失败时保留快照，两小时后额外补查一次。Instagram 仅在设置 `IG_BUSINESS_ID` 和 `IG_ACCESS_TOKEN` 且获授权后按账号更新，否则保留档案。外租、细分能力、经典战术解读仍是编辑资料，ESPN 不保证完整伤停信息。

在根目录运行 `npx vercel dev --local` 可验证多服务路由。开发环境需要独立的 `DJANGO_SECRET_KEY` 和测试用 `CITY_DATABASE_URL`。单独使用本机 MySQL 时，在 `backend` 中用 `uv sync --extra mysql` 和 `uv run --extra mysql python manage.py runserver`。

## 免费预览站：Render + Neon

使用项目根目录的 `Dockerfile` 和 `render.yaml`，前端和 Django 共用一个站点。此方案不需要再配置 Netlify 或本机 MySQL。原有分开部署说明见下方。

1. 将发布包解压，作为一个独立的 GitHub 私有仓库提交。仓库根目录应包含 `render.yaml`、`.github/workflows/daily.yml`、`backend/` 和 `frontend/`。保留隐藏目录，不上传本机环境文件。
2. 在 Neon Free 创建 PostgreSQL 项目，优先选与站点相近的地区。从 Connect 取得带 SSL 的连接地址，仅填入托管平台的机密设置。
3. 在 Render 新建 Blueprint，连接这个仓库，确认计划为 Free，设置 `CITY_DATABASE_URL`。每次启动先迁移空表，服务域名从平台读取。新站默认开放普通账号注册，设置 `CITY_ALLOW_SIGNUP=false` 可关闭。
4. 将同一个 `CITY_DATABASE_URL` 加入 GitHub 仓库 Settings → Secrets and variables → Actions。首次部署成功后在 Actions → City daily data → Run workflow 执行一次。之后计划每天北京时间 08:00 运行，平台排队时可能延迟。运行不依赖个人电脑。正式阵容及回放来自 ESPN，单独制作的赛前预测文件不会随此任务上传。
5. 检查 `/status`、`/api/squad/current/`、`/replays`，用普通账号验证登录和跨设备恢复。免费服务冷启动可能需要约一分钟，本机已有账号和存档不会自动转移。

## 其他方案：单独部署前后端

先使用独立的预览站验证。账号和战术都保存在 Django 所连接的 MySQL 中；本机数据库不会自动上传。只迁移需要的比赛数据。

## 后端

1. 在 Railway 或 Render 等支持容器的平台，以 `backend/` 为构建目录，使用其中的 Dockerfile。连接独立持久化 MySQL 8，使用私网地址和专用库。启用 HTTPS，确保入口移除外部传入的 `X-Forwarded-Proto` 后按实际协议重新设置。
2. 在平台设置 `MYSQL_HOST`、`MYSQL_PORT`、`MYSQL_DATABASE`、`MYSQL_USER`、`MYSQL_PASSWORD` 和独立随机 `DJANGO_SECRET_KEY`。不要上传本机 `.env`。前端域名和后端域名按实际替换：

```dotenv
CITY_PRODUCTION=true
DJANGO_DEBUG=false
DJANGO_ALLOWED_HOSTS=api.example.org,city.example.org
DJANGO_CSRF_TRUSTED_ORIGINS=https://city.example.org
CORS_ALLOWED_ORIGINS=https://city.example.org
CITY_ALLOW_SIGNUP=false
```

3. 发布前运行 `python manage.py check --deploy` 和 `python manage.py migrate --noinput`，再启动容器。检查 `/api/health/`。HSTS 仅适用于该主机，未启用所有子域和预加载。入口需为 `/api/account/` 设置请求频率限制，并禁止缓存账号及战术库响应。确认注册策略后可设置 `CITY_ALLOW_SIGNUP=true`。默认关闭时可在平台控制台运行 `python manage.py createsuperuser` 创建管理员，并用 Django 用户管理命令或管理站点创建普通用户，日常操作使用普通账号。
4. 首次执行 `python manage.py sync_football --source espn`。使用相同镜像及数据库设置一个每日 UTC 00:00（北京时间 08:00）的任务，执行同一命令，保留失败日志。免费同步不需要付费密钥。赛前预测另需向 `STUDIO_DATA_DIR` 提供更新后的 `forecast.json` 与 `results.json`，执行 `python manage.py sync_football --source studio`；没有这些文件时不要把正式名单当作预测。旧站文件不在镜像内。

## 前端

1. 新建 Netlify 预览站，根目录为 `frontend/`（仓库包含上级目录时加对应前缀），使用该目录的 `netlify.toml`。设置 `CITY_BACKEND_ORIGIN=https://api.example.org`，不要附加 `/api`。`VITE_API_BASE_URL` 保留 `/api`，仅用同源路径。
2. 核对预览站域名与后端可信来源完全相同。检查 `/status` 和 `/replays` 刷新、登录后的会话保持、保存、换浏览器登录恢复、退出、他人不可见。反向代理必须保留请求的 Cookie、Origin、响应的 Set-Cookie 和 Cache-Control；账号接口不能被 CDN 缓存。
3. 通过后再切换正式域名，并同步更新后端可信来源。保留旧静态站和数据库备份，回退时恢复上次前端发布以及兼容的后端镜像。
