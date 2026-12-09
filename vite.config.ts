import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({command}) => {
  return {
    base: command === 'build' ? process.env.VITE_BASE_PATH || './' : '/',
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [],
        manifest: {
          name: 'LumenDrop — Music Visualizer',
          short_name: 'LumenDrop',
          description:
            'Mobile & desktop MilkDrop WebGL2/WebGPU music visualizer with FSR-style upscaling, frame generation, shader lyrics, and video export.',
          theme_color: '#06070a',
          background_color: '#06070a',
          display: 'standalone',
          display_override: ['window-controls-overlay', 'standalone', 'minimal-ui'],
          orientation: 'any',
          start_url: './',
          scope: './',
          id: './',
          categories: ['music', 'entertainment', 'multimedia'],
          icons: [
            {
              src: 'pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
          file_handlers: [
            {
              action: './',
              accept: {
                'audio/*': ['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac', '.opus', '.webm'],
                'text/plain': ['.lrc'],
              },
            },
          ],
        },
        includeManifestIcons: false,
        workbox: {
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
          globIgnores: ['presets/**/*', '404.html'],
          navigateFallbackDenylist: [/^\/api\//],
          runtimeCaching: [
            {
              urlPattern: /\/presets\/.*\.json$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'lumendrop-presets-cache',
                expiration: {
                  maxEntries: 2000,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {statuses: [0, 200]},
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.(?:googleapis|gstatic)\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'lumendrop-google-fonts',
                expiration: {
                  maxEntries: 24,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {statuses: [0, 200]},
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(ROOT_DIR, 'dist');
          const srcAssets = path.resolve(ROOT_DIR, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
      // Emits static Butterchurn preset catalog, .nojekyll, and 404.html SPA fallback for GitHub Pages
      {
        name: 'github-pages-static-presets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(ROOT_DIR, 'dist');
          if (!fs.existsSync(distDir)) {
            return;
          }

          // 1. Ensure GitHub Pages serves static files without Jekyll filtering
          fs.writeFileSync(path.join(distDir, '.nojekyll'), '');

          // 2. Copy index.html to 404.html for clean SPA fallback routing
          const indexHtml = path.join(distDir, 'index.html');
          if (fs.existsSync(indexHtml)) {
            fs.copyFileSync(indexHtml, path.join(distDir, '404.html'));
          }

          // 3. Emit static MilkDrop preset index and indexed JSON items
          const convertedDir = path.resolve(
            ROOT_DIR,
            'node_modules/butterchurn-presets/presets/converted'
          );
          if (!fs.existsSync(convertedDir)) {
            return;
          }

          const entries = fs
            .readdirSync(convertedDir, {withFileTypes: true})
            .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
            .map((entry) => entry.name.slice(0, -5))
            .sort((a, b) => a.localeCompare(b, undefined, {sensitivity: 'base'}));

          const presetsDir = path.join(distDir, 'presets');
          const itemsDir = path.join(presetsDir, 'items');
          fs.mkdirSync(itemsDir, {recursive: true});

          entries.forEach((name, idx) => {
            const srcFile = path.join(convertedDir, `${name}.json`);
            const destFile = path.join(itemsDir, `${idx}.json`);
            fs.copyFileSync(srcFile, destFile);
          });

          fs.writeFileSync(
            path.join(presetsDir, 'index.json'),
            JSON.stringify({total: entries.length, names: entries})
          );
        },
      },
    ],
    resolve: {
      alias: {
        '@': ROOT_DIR,
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
