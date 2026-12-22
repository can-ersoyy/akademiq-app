import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  server: { proxy: { '/api': 'http://127.0.0.1:8787' } },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  plugins: [react(), VitePWA({
    registerType: 'prompt',
    manifest: {
      name: 'akademiq', short_name: 'akademiq', description: 'Private study courses from Moodle zips', start_url: '/', display: 'standalone', background_color: '#e6ebf2', theme_color: '#e6ebf2',
      icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
    },
    workbox: {
      globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff2,wasm,ttf,pfb,bcmap,icc}'],
      maximumFileSizeToCacheInBytes: 8e6,
      navigateFallback: 'index.html',
      navigateFallbackDenylist: [/^\/api\//, /^\/download\//],
    },
  })],
})
