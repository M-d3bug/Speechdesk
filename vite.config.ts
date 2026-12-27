import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

const NEEDED_ANT_CORES = new Set(['antpar', 'clear', 'ear', 'uhm', 'voz', 'who']);

function isNeededBuildFile(fileName: string): boolean {
  if (fileName === 'antpar.wasm') return true;
  for (const core of NEEDED_ANT_CORES) {
    if (
      fileName === `${core}.js` ||
      fileName === `${core}.wasm` ||
      fileName === `bridge-${core}.js` ||
      fileName === `runtime-${core}.js`
    ) {
      return true;
    }
  }
  return false;
}

function copyStaticAiRuntimes(): Plugin {
  const antWebRoot = path.resolve(__dirname, 'node_modules/@desert-ant-labs/ant-web');
  const ortDist = path.resolve(__dirname, 'node_modules/onnxruntime-web/dist');

  return {
    name: 'copy-static-ai-runtimes',
    closeBundle(error?: Error): void {
      if (error) return;
      const distDir = path.resolve(__dirname, 'dist');
      if (!fs.existsSync(distDir)) return;

      // 1. Copy @desert-ant-labs/ant-web worker & selected core WASMs
      if (fs.existsSync(antWebRoot)) {
        const antSrc = path.join(antWebRoot, 'src');
        const antOutSrc = path.join(distDir, 'ant-web/src');
        if (fs.existsSync(antSrc)) {
          fs.cpSync(antSrc, antOutSrc, {recursive: true, force: true});
        }
        const coresJs = path.join(antWebRoot, 'builds/cores.js');
        if (fs.existsSync(coresJs)) {
          fs.mkdirSync(path.join(distDir, 'ant-web/builds'), {recursive: true});
          fs.copyFileSync(coresJs, path.join(distDir, 'ant-web/builds/cores.js'));
        }
        for (const arch of ['simd128', 'relaxed']) {
          const archSrc = path.join(antWebRoot, 'builds', arch);
          const archOut = path.join(distDir, 'ant-web/builds', arch);
          if (!fs.existsSync(archSrc)) continue;
          fs.mkdirSync(archOut, {recursive: true});
          for (const f of fs.readdirSync(archSrc)) {
            if (isNeededBuildFile(f)) {
              fs.copyFileSync(path.join(archSrc, f), path.join(archOut, f));
            }
          }
        }
      }

      // 2. Copy onnxruntime-web WASM & MJS files
      if (fs.existsSync(ortDist)) {
        const ortOut = path.join(distDir, 'ort');
        fs.mkdirSync(ortOut, {recursive: true});
        for (const f of fs.readdirSync(ortDist)) {
          if (f.endsWith('.wasm') || f.endsWith('.mjs')) {
            fs.copyFileSync(path.join(ortDist, f), path.join(ortOut, f));
          }
        }
      }
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split('?')[0] || '';

        const antIdx = url.indexOf('/ant-web/');
        if (antIdx !== -1) {
          const rel = url.slice(antIdx + '/ant-web/'.length);
          const normalized = path.normalize(rel).replace(/^(\.\.(\/|\\|$))+/, '');
          const full = path.join(antWebRoot, normalized);
          if (full.startsWith(antWebRoot) && fs.existsSync(full) && fs.statSync(full).isFile()) {
            if (full.endsWith('.wasm')) res.setHeader('Content-Type', 'application/wasm');
            else if (full.endsWith('.js') || full.endsWith('.mjs')) {
              res.setHeader('Content-Type', 'application/javascript');
            }
            fs.createReadStream(full).pipe(res);
            return;
          }
        }

        const ortIdx = url.indexOf('/ort/');
        if (ortIdx !== -1) {
          const file = path.basename(url.slice(ortIdx + '/ort/'.length));
          const full = path.join(ortDist, file);
          if ((file.endsWith('.wasm') || file.endsWith('.mjs')) && fs.existsSync(full)) {
            if (file.endsWith('.wasm')) res.setHeader('Content-Type', 'application/wasm');
            else res.setHeader('Content-Type', 'application/javascript');
            fs.createReadStream(full).pipe(res);
            return;
          }
        }

        next();
      });
    },
  };
}

export default defineConfig(() => {
  const repoName = process.env.GITHUB_REPOSITORY?.split('/')[1];
  const base = repoName && !repoName.endsWith('.github.io') ? `/${repoName}/` : '/';

  return {
    base,
    plugins: [
      react(),
      tailwindcss(),
      copyStaticAiRuntimes(),
      VitePWA({
        strategies: 'injectManifest',
        srcDir: 'src',
        filename: 'sw.ts',
        registerType: 'autoUpdate',
        injectRegister: false,
        includeAssets: [
          'icon.svg',
          'icon-light.svg',
          'apple-touch-icon.png',
          'apple-touch-icon-light.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-light-512x512.png',
        ],
        manifest: {
          id: base,
          name: 'Speechdesk',
          short_name: 'Speechdesk',
          description:
            'In-browser audio and video transcription (Phonon-2.5 and Whisper) plus local speech utilities.',
          theme_color: '#1A1517',
          background_color: '#1A1517',
          display: 'standalone',
          start_url: base,
          scope: base,
          share_target: {
            action: `${base}share`,
            method: 'POST',
            enctype: 'multipart/form-data',
            params: {
              files: [
                {
                  name: 'media',
                  accept: [
                    'audio/*', 'video/*', 'application/ogg',
                    '.mp3', '.m4a', '.aac', '.wav', '.ogg', '.opus', '.flac', '.amr', '.mp4', '.webm', '.mov', '.mkv',
                  ],
                },
              ],
            },
          },
          icons: [
            {
              src: `${base}pwa-192x192.png`,
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: `${base}pwa-512x512.png`,
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: `${base}pwa-maskable-512x512.png`,
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        injectManifest: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          globIgnores: ['**/ort/**', '**/ant-web/**'],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build' as const,
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    worker: {
      format: 'es' as const,
    },
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
      exclude: [
        '@huggingface/transformers',
        'onnxruntime-web',
        'onnxruntime-web/webgpu',
        '@desert-ant-labs/ant-web',
        '@desert-ant-labs/clear',
        '@desert-ant-labs/ear',
        '@desert-ant-labs/uhm',
        '@desert-ant-labs/who',
      ],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
