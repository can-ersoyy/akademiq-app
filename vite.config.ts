import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

const git = (f: string) => { try { return execSync(`git log -1 --format=${f}`).toString().trim() } catch { return '' } }
const build = {
  id: (process.env.WORKERS_CI_COMMIT_SHA || git('%H') || 'dev').slice(0, 12),
  time: Number(git('%ct')) || Math.floor(Date.now() / 1000),
}

export default defineConfig({
  define: { __BUILD__: JSON.stringify(build), __PYODIDE__: JSON.stringify(JSON.parse(readFileSync('node_modules/pyodide/package.json', 'utf8')).version) },
  server: { proxy: { '/api': 'http://127.0.0.1:8787' } },
  build: { assetsDir: 'static', target: 'es2022', chunkSizeWarningLimit: 1500 },
  worker: { format: 'es' },
  plugins: [react(), VitePWA({
    registerType: 'prompt',
    manifest: {
      name: 'akademiq', short_name: 'akademiq', description: 'Private study courses from Moodle zips', id: '/', start_url: '/', scope: '/', orientation: 'any', lang: 'en', categories: ['education'], display: 'standalone', background_color: '#eceae3', theme_color: '#eceae3',
      icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
    },
    workbox: {
      importScripts: ['/heal.js'],
      globIgnores: ['heal.js', 'py/**', 'static/notebook.worker-*.js', 'static/local.worker-*.js', 'static/bit.worker-*.js', 'static/ort-wasm-*.wasm', 'static/lexend-*.woff2', 'static/source-serif-4-*.woff2', 'static/archivo-*.woff2', 'static/stix-two-text-*.woff2'],
      // Large and only for those who turn on the AI on their device, or let it hear.
      runtimeCaching: [
        // The letters of the studio and folio designs: only for those who choose one of them.
        { urlPattern: /\/static\/(?:lexend|source-serif-4|archivo|stix-two-text)-[^/]+\.woff2$/, handler: 'CacheFirst', options: { cacheName: 'akademiq-letters', expiration: { maxEntries: 40 } } },
        { urlPattern: /\/static\/local\.worker-[^/]+\.js$/, handler: 'CacheFirst', options: { cacheName: 'akademiq-local', expiration: { maxEntries: 1 } } },
        { urlPattern: /\/py\/[^/]+\/[^/]+$|\/static\/notebook\.worker-[^/]+\.js$|^https:\/\/cdn\.jsdelivr\.net\/pyodide\/|^https:\/\/files\.pythonhosted\.org\//, handler: 'CacheFirst', options: { cacheName: 'akademiq-python', expiration: { maxEntries: 90 } } },
        { urlPattern: /\/static\/ort-wasm-[^/]+\.wasm$/, handler: 'CacheFirst', options: { cacheName: 'akademiq-speech', expiration: { maxEntries: 2 } } },
      ],
      cleanupOutdatedCaches: true,
      dontCacheBustURLsMatching: /^static\//,
      globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff2,wasm,ttf,pfb,bcmap,icc}'],
      maximumFileSizeToCacheInBytes: 8e6,
      navigateFallback: 'index.html',
      navigateFallbackDenylist: [/^\/api\//, /^\/download\//, /\.zip$/],
    },
  }), ],
})
