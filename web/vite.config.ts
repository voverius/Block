import { readFileSync } from 'node:fs'
import { defineConfig } from 'vitest/config'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { DRAWING_PATTERN } from './src/lib/drawingUrls'

/** Unix seconds of this build: sent with every sync, and the minimum the server then demands. */
const BUILD_ID = Math.floor(Date.now() / 1000)

/** The version of Block. `Cargo.toml` is its only home. */
const VERSION = /^version = "(.+)"$/m.exec(
  readFileSync(new URL('../Cargo.toml', import.meta.url), 'utf8'),
)?.[1]

/** Writes `build.json` next to index.html; the server reads it as the minimum build to accept. */
const buildInfo = (): Plugin => ({
  name: 'block-build-info',
  generateBundle() {
    this.emitFile({
      type: 'asset',
      fileName: 'build.json',
      source: JSON.stringify({ id: BUILD_ID }),
    })
  },
})

export default defineConfig({
  define: { __BUILD_ID__: BUILD_ID, __VERSION__: JSON.stringify(VERSION) },
  plugins: [
    buildInfo(),
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/icon.svg'],
      manifest: {
        name: 'Block',
        short_name: 'Block',
        description: 'Calendar time blocking and time tracking',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        theme_color: '#111111',
        background_color: '#111111',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        importScripts: ['push-sw.js'],
        navigateFallback: '/index.html',
        // Answered by the server or by what stands in front of it. Cloudflare Access ends a sign-in
        // under /cdn-cgi/: a stored page there would lose it, and with it every later update.
        navigateFallbackDenylist: [/^\/api\//, /^\/cdn-cgi\//],
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
        // The address of a picture has its hash, so what was seen once is right for good.
        runtimeCaching: [
          {
            urlPattern: /\/api\/people\/[^/]+\/picture\?v=/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'block-pictures',
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 20 },
            },
          },
          // the exercise drawings, kept once shown; nothing else from outside
          {
            urlPattern: DRAWING_PATTERN,
            handler: 'CacheFirst',
            options: {
              cacheName: 'sports-drawings',
              cacheableResponse: { statuses: [200] },
              matchOptions: { ignoreVary: true },
            },
          },
        ],
      },
    }),
  ],
  server: { proxy: { '/api': 'http://localhost:8080' } },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
})
