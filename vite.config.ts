import { execSync } from 'node:child_process'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { bundle } from './bundle.ts'

const git = (f: string) => { try { return execSync(`git log -1 --format=${f}`).toString().trim() } catch { return '' } }
const build = {
  id: (process.env.WORKERS_CI_COMMIT_SHA || git('%H') || 'dev').slice(0, 12),
  time: Number(git('%ct')) || Math.floor(Date.now() / 1000),
  // The last Android app that was given out. Apps already installed still take web updates.
  native: '2',
}

export default defineConfig({
  define: { __BUILD__: JSON.stringify(build) },
  server: { proxy: { '/api': 'http://127.0.0.1:8787' } },
  build: { assetsDir: 'static', target: 'es2022', chunkSizeWarningLimit: 1500 },
  worker: { format: 'es' },
  plugins: [react(), VitePWA({
    registerType: 'prompt',
    manifest: {
      name: 'akademiq', short_name: 'akademiq', description: 'Private study courses from Moodle zips', id: '/', start_url: '/', scope: '/', orientation: 'any', lang: 'en', categories: ['education'], display: 'standalone', background_color: '#e6ebf2', theme_color: '#e6ebf2',
      icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
    },
    workbox: {
      importScripts: ['/heal.js'],
      globIgnores: ['heal.js', 'static/local.worker-*.js', 'static/bit.worker-*.js', 'static/ort-wasm-*.wasm'],
      // Large and only for those who turn on the AI on their device, or let it hear.
      runtimeCaching: [
        { urlPattern: /\/static\/local\.worker-[^/]+\.js$/, handler: 'CacheFirst', options: { cacheName: 'akademiq-local', expiration: { maxEntries: 1 } } },
        { urlPattern: /\/static\/ort-wasm-[^/]+\.wasm$/, handler: 'CacheFirst', options: { cacheName: 'akademiq-speech', expiration: { maxEntries: 2 } } },
      ],
      cleanupOutdatedCaches: true,
      dontCacheBustURLsMatching: /^static\//,
      globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff2,wasm,ttf,pfb,bcmap,icc}'],
      maximumFileSizeToCacheInBytes: 8e6,
      navigateFallback: 'index.html',
      navigateFallbackDenylist: [/^\/api\//, /^\/download\//],
    },
  }), bundle(build)],
})
