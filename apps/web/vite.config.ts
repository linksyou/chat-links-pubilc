import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue()],
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, '')
      }
    }
  },
  build: {
    modulePreload: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalizedId = id.replace(/\\/g, '/')

          if (normalizedId.includes('/src/utils/metrics.ts')) {
            return 'runtime-metrics'
          }

          if (normalizedId.includes('/node_modules/')) {
            if (normalizedId.includes('/naive-ui/') || normalizedId.includes('/@vicons/')) {
              return 'naive-ui'
            }
          }
        }
      }
    }
  }
})
