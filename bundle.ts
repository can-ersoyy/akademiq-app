import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'
import type { Plugin } from 'vite'

/** Packs the finished site for the Android app, which updates itself from this file. */
export const bundle = (build: { id: string; time: number; native: string }): Plugin => ({
  name: 'akademiq-bundle', apply: 'build', enforce: 'post',
  closeBundle: {
    order: 'post', sequential: true,
    async handler() {
      const walk = (d: string): string[] => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p] })
      const out = new Uint8ArrayWriter(), zip = new ZipWriter(out, { useWebWorkers: false })
      // The service worker and headers are for the website only.
      for (const f of walk('dist')) { const n = relative('dist', f).replace(/\\/g, '/'); if (!/^(sw\.js|heal\.js|workbox-|_headers|update\/|registerSW|static\/local\.worker)/.test(n)) await zip.add(n, new Uint8ArrayReader(new Uint8Array(readFileSync(f)))) }
      const data = await zip.close()
      mkdirSync('dist/update', { recursive: true })
      writeFileSync('dist/update/bundle.zip', data)
      writeFileSync('dist/update/version.json', JSON.stringify({ ...build, sha256: createHash('sha256').update(data).digest('hex'), size: data.length }))
    },
  },
})
