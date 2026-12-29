// 部署时只接受真实的 HTTPS 服务根地址，避免把 API 误转到首页。
import { mkdir, writeFile } from 'node:fs/promises'
const target = new URL(process.env.CITY_BACKEND_ORIGIN || 'about:blank')
if (target.protocol !== 'https:' || target.pathname !== '/' || target.username || target.password ||
    target.search || target.hash || ['localhost','127.0.0.1'].includes(target.hostname)) {
  throw new Error('请设置 CITY_BACKEND_ORIGIN 为后端 HTTPS 根地址。')
}
await mkdir('public', { recursive: true })
await writeFile('public/_redirects', `/api/* ${target.origin}/api/:splat 200!\n/* /index.html 200\n`)
