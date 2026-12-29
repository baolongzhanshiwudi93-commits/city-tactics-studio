// 浏览器只走同域公开路由，账号和阵容共用会话。
export const apiBase = '/api'
export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}
export async function getJson<T>(path: string): Promise<T> {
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
