// 开发与生产均使用同源路径，由开发代理或部署反向代理转发。
export const apiBase = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '')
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
