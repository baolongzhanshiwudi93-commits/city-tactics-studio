// 保留前端 Host，登录与战术库写操作使用同源校验。
import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig(({ mode }) => ({
  plugins: [vue()],
  // 联调时由 Vercel 分配端口和路由，独立启动 Vite 才需要代理。
  server: loadEnv(mode, '.', 'VERCEL').VERCEL === '1' ? {} : {
    host: '127.0.0.1', port: 5173, strictPort: true,
    proxy: {
      '^/api(?:-auth)?/': { target: loadEnv(mode, '.', 'CITY_').CITY_API_PROXY_TARGET || 'http://127.0.0.1:8000' },
    },
  },
}))
