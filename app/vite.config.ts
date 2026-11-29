import path from "path"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { inspectAttr } from 'kimi-plugin-inspect-react'

// https://vite.dev/config/
export default defineConfig({
  base: './',
  plugins: [inspectAttr(), react()],
  server: {
    port: 3000,
    // The native build output holds tens of thousands of files; watching them slows every cold start.
    watch: { ignored: ['**/src-tauri/**', '**/test-results/**', '**/dist/**'] },
  },
  optimizeDeps: {
    include: ['adhan'],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
