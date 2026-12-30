// 浏览器只走同域公开路由。GET 自动重试，失败时用上次成功缓存兜底并通知外壳标注。
export const apiBase = '/api'
export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}
const CACHE_PREFIX = 'city-api-cache-v1:'
export interface CacheMeta { path: string; at: number }
function readCache<T>(path: string): { data: T; at: number } | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + path)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return parsed && 'data' in parsed && typeof parsed.at === 'number' ? parsed : null
  } catch { return null }
}
function writeCache(path: string, data: unknown) {
  try { localStorage.setItem(CACHE_PREFIX + path, JSON.stringify({ data, at: Date.now() })) } catch { /* 存储满则跳过 */ }
}
async function fetchOnce<T>(path: string): Promise<T> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 8000)
  try {
    const response = await fetch(`${apiBase}/${path}`, {
      signal: controller.signal, headers: { Accept: 'application/json' },
    })
    if (!response.ok) {
      throw new ApiError(response.status, response.status === 404 ? '暂时没有对应数据。' : '数据暂时无法读取，请稍后重试。')
    }
    return await response.json() as T
  } finally { window.clearTimeout(timer) }
}
export interface JsonMeta<T> { data: T; stale: boolean; cachedAt: number | null }
export async function getJsonMeta<T>(path: string, retries = 2): Promise<JsonMeta<T>> {
  let lastError: unknown
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const data = await fetchOnce<T>(path)
      writeCache(path, data)
      return { data, stale: false, cachedAt: null }
    } catch (e) {
      lastError = e
      if (e instanceof ApiError && e.status === 404) break
      if (attempt < retries) await new Promise(r => window.setTimeout(r, 600 * (attempt + 1)))
    }
  }
  const cached = readCache<T>(path)
  if (cached) {
    window.dispatchEvent(new CustomEvent<CacheMeta>('city-api-cache', { detail: { path, at: cached.at } }))
    return { data: cached.data, stale: true, cachedAt: cached.at }
  }
  throw lastError
}
export async function getJson<T>(path: string, retries = 2): Promise<T> {
  return (await getJsonMeta<T>(path, retries)).data
}
