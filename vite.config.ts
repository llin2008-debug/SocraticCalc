import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import {
  handleChatProxyPost,
  onRequestOptions as chatOptions
} from './functions/api/chat';
import {
  onRequestOptions as searchOptions,
  onRequestPost as searchPost
} from './functions/api/search';
import {
  onRequestOptions as syncPushOptions,
  onRequestPost as syncPushPost
} from './functions/api/sync/push';
import {
  onRequestGet as syncPullGet,
  onRequestOptions as syncPullOptions
} from './functions/api/sync/pull';
import {
  onRequestGet as syncBlobGet,
  onRequestOptions as syncBlobOptions,
  onRequestPost as syncBlobPost
} from './functions/api/sync/blob';
import {
  createInMemorySyncD1,
  type MockSyncD1Snapshot
} from './src/lib/sync/mockSyncD1';

const MAX_BODY_BYTES = 10 * 1024 * 1024;

class PayloadTooLargeError extends Error {
  constructor() {
    super('Request body exceeds 10MB limit.');
  }
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

function readRawBodyWithLimit(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > MAX_BODY_BYTES) {
        settled = true;
        reject(new PayloadTooLargeError());
        req.resume();
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

/**
 * 将 Web Standard Response 流式桥接至 Node ServerResponse
 * - SSE 场景逐块 write + flush()，严禁缓冲整包 webResponse.text()
 */
async function pipeWebResponseToNode(
  res: ServerResponse,
  webResponse: Response
): Promise<void> {
  if (res.writableEnded) return;
  const contentType = webResponse.headers.get('content-type') || '';
  const isSse = contentType.toLowerCase().includes('text/event-stream');
  const flushableRes = res as ServerResponse & { flush?: () => void };

  res.statusCode = webResponse.status;
  webResponse.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (isSse && (lower === 'content-length' || lower === 'transfer-encoding')) {
      return;
    }
    res.setHeader(key, value);
  });

  if (isSse) {
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
  }

  if (!webResponse.body) {
    if (!res.writableEnded) {
      res.end();
    }
    return;
  }

  const reader = webResponse.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done || res.writableEnded) break;
      if (value && value.byteLength > 0) {
        res.write(Buffer.from(value));
        if (isSse) {
          flushableRes.flush?.();
        }
      }
    }
  } finally {
    reader.releaseLock();
    if (!res.writableEnded) {
      res.end();
    }
  }
}

/**
 * 本地开发专用 /api/chat 与 /api/search 中间件：
 * - 统一复用 Cloudflare Pages Functions（functions/api/{chat,search}.ts）单一真源
 * - /api/chat 显式启用 dev-only allowPrivateUpstream 放行本地 Ollama 与局域网模型（线上严格拦截）
 * - 使用 pipeWebResponseToNode 实现 SSE 真流式与断连中止
 */
function socraticChatProxyPlugin(): Plugin {
  return {
    name: 'socratic-chat-proxy',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url || '';
        const pathname = rawUrl.split('?')[0];
        if (pathname !== '/api/chat' && pathname !== '/api/search') {
          next();
          return;
        }

        const method = (req.method || 'GET').toUpperCase();
        if (method === 'OPTIONS') {
          const optRes = pathname === '/api/chat' ? chatOptions() : searchOptions();
          await pipeWebResponseToNode(res, optRes);
          return;
        }

        if (method !== 'POST') {
          sendJson(res, 405, {
            error: `Method Not Allowed. Use POST ${pathname}.`
          });
          return;
        }

        let bodyText: string;
        try {
          bodyText = await readRawBodyWithLimit(req);
        } catch (err) {
          if (err instanceof PayloadTooLargeError) {
            sendJson(res, 413, { error: err.message });
            return;
          }
          sendJson(res, 400, { error: 'Invalid request body.' });
          return;
        }

        const abortController = new AbortController();
        const onClientClose = () => {
          if (!res.writableEnded) {
            abortController.abort();
          }
        };
        req.on('close', onClientClose);
        res.on('close', onClientClose);

        try {
          const host = req.headers.host || 'localhost:5173';
          const fullUrl = `http://${host}${rawUrl}`;
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) {
            const lower = k.toLowerCase();
            if (lower === 'content-length' || lower === 'host') continue;
            if (typeof v === 'string') headers.set(k, v);
            else if (Array.isArray(v)) headers.set(k, v.join(', '));
          }

          const webRequest = new Request(fullUrl, {
            method: 'POST',
            headers,
            body: bodyText,
            signal: abortController.signal
          });

          const webResponse =
            pathname === '/api/chat'
              ? await handleChatProxyPost(webRequest, {
                  allowPrivateUpstream: true
                })
              : await searchPost({ request: webRequest });

          await pipeWebResponseToNode(res, webResponse);
        } catch (error) {
          if (abortController.signal.aborted || res.headersSent) {
            if (!res.writableEnded) {
              res.end();
            }
            return;
          }
          const message =
            error instanceof Error ? error.message : 'Local API proxy failed.';
          if (pathname === '/api/search') {
            sendJson(res, 200, {
              provider: 'none',
              results: [],
              fallback: 'local_only',
              warning: '联网搜索暂不可用，已降级为仅本地定理库与真题库模式。'
            });
          } else {
            sendJson(res, 502, { error: `上游模型接口转发失败：${message}` });
          }
        } finally {
          req.off('close', onClientClose);
          res.off('close', onClientClose);
        }
      });
    }
  };
}

/**
 * 零依赖 MathLive 字体静态资源插件：
 * - dev 下拦截 /mathlive-fonts/*.woff2 直接读取 node_modules/mathlive/fonts（0 字体 404）
 * - build 下仅复制 .woff2 到 dist/mathlive-fonts/，避免音效与非 woff2 字体膨胀 precache
 */
function mathliveFontsPlugin(): Plugin {
  const fontsDir = path.resolve(process.cwd(), 'node_modules/mathlive/fonts');
  const urlPrefix = '/mathlive-fonts/';
  let outDir = 'dist';

  return {
    name: 'socratic-mathlive-fonts',
    configResolved(config) {
      outDir = config.build.outDir || 'dist';
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url || '').split('?')[0];
        if (!pathname.startsWith(urlPrefix)) {
          next();
          return;
        }
        const fileName = path.basename(decodeURIComponent(pathname.slice(urlPrefix.length)));
        if (!fileName || !fileName.endsWith('.woff2') || fileName.includes('..')) {
          res.statusCode = 404;
          res.end('Not found');
          return;
        }
        const target = path.join(fontsDir, fileName);
        if (!fs.existsSync(target)) {
          res.statusCode = 404;
          res.end('Font not found');
          return;
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', 'font/woff2');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        fs.createReadStream(target).pipe(res);
      });
    },
    writeBundle() {
      if (!fs.existsSync(fontsDir)) return;
      const destDir = path.resolve(process.cwd(), outDir, 'mathlive-fonts');
      fs.mkdirSync(destDir, { recursive: true });
      const entries = fs.readdirSync(fontsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.woff2')) continue;
        fs.copyFileSync(
          path.join(fontsDir, entry.name),
          path.join(destDir, entry.name)
        );
      }
    }
  };
}

function resolveBuildInfo(): {
  version: string;
  commit: string;
  buildTime: string;
} {
  let version = '0.1.0';
  try {
    const pkgRaw = fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8');
    const pkg = JSON.parse(pkgRaw) as { version?: string };
    if (typeof pkg.version === 'string' && pkg.version.trim()) {
      version = pkg.version.trim();
    }
  } catch {
    // 忽略读取失败
  }

  let commit =
    process.env.CF_PAGES_COMMIT_SHA?.slice(0, 7) ||
    process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ||
    '';
  if (!commit) {
    try {
      commit = execSync('git rev-parse --short HEAD', {
        cwd: __dirname,
        stdio: ['ignore', 'pipe', 'ignore']
      })
        .toString('utf8')
        .trim();
    } catch {
      commit = 'local';
    }
  }

  return {
    version,
    commit,
    buildTime: new Date().toISOString()
  };
}

/**
 * 本地开发 /api/sync/* Mock 中间件：
 * - 直接复用 functions/api/sync/{push,pull,blob}.ts 与 createInMemorySyncD1，保证与 Cloudflare D1 100% 行为一致
 * - 状态自动持久化到 .wrangler/dev-sync-mock.json（已在 .gitignore 中），支持重启 dev 保留双端测试数据
 */
function socraticSyncMockPlugin(): Plugin {
  const snapshotPath = path.resolve(
    process.cwd(),
    '.wrangler/dev-sync-mock.json'
  );

  let initialSnapshot: Partial<MockSyncD1Snapshot> | undefined;
  try {
    if (fs.existsSync(snapshotPath)) {
      initialSnapshot = JSON.parse(
        fs.readFileSync(snapshotPath, 'utf8')
      ) as Partial<MockSyncD1Snapshot>;
    }
  } catch {
    initialSnapshot = undefined;
  }

  const mockDb = createInMemorySyncD1({
    initial: initialSnapshot,
    onPersist(snapshot) {
      try {
        fs.mkdirSync(path.dirname(snapshotPath), { recursive: true });
        fs.writeFileSync(snapshotPath, JSON.stringify(snapshot), 'utf8');
      } catch {
        // 忽略本地开发临时文件写入异常
      }
    }
  });

  return {
    name: 'socratic-sync-dev-mock',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url || '';
        const pathname = rawUrl.split('?')[0];
        if (
          pathname !== '/api/sync/push' &&
          pathname !== '/api/sync/pull' &&
          pathname !== '/api/sync/blob'
        ) {
          next();
          return;
        }

        try {
          const method = (req.method || 'GET').toUpperCase();
          const host = req.headers.host || 'localhost:5173';
          const fullUrl = `http://${host}${rawUrl}`;
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) {
            if (typeof v === 'string') headers.set(k, v);
            else if (Array.isArray(v)) headers.set(k, v.join(', '));
          }

          let bodyText: string | undefined;
          if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
            bodyText = await readRawBodyWithLimit(req);
          }

          const webRequest = new Request(fullUrl, {
            method,
            headers,
            body: bodyText
          });
          const ctx = { request: webRequest, env: { SYNC_DB: mockDb } };

          let webResponse: Response;
          if (pathname === '/api/sync/push') {
            webResponse =
              method === 'OPTIONS'
                ? syncPushOptions(ctx)
                : method === 'POST'
                  ? await syncPushPost(ctx)
                  : new Response(JSON.stringify({ ok: false, error: 'Method Not Allowed' }), { status: 405 });
          } else if (pathname === '/api/sync/pull') {
            webResponse =
              method === 'OPTIONS'
                ? syncPullOptions(ctx)
                : method === 'GET'
                  ? await syncPullGet(ctx)
                  : new Response(JSON.stringify({ ok: false, error: 'Method Not Allowed' }), { status: 405 });
          } else {
            webResponse =
              method === 'OPTIONS'
                ? syncBlobOptions(ctx)
                : method === 'GET'
                  ? await syncBlobGet(ctx)
                  : method === 'POST'
                    ? await syncBlobPost(ctx)
                    : new Response(JSON.stringify({ ok: false, error: 'Method Not Allowed' }), { status: 405 });
          }

          res.statusCode = webResponse.status;
          webResponse.headers.forEach((value, key) => {
            res.setHeader(key, value);
          });
          const respText = await webResponse.text();
          res.end(respText);
        } catch (error) {
          const msg =
            error instanceof Error ? error.message : 'Local sync mock failed.';
          sendJson(res, 500, { ok: false, error: msg });
        }
      });
    }
  };
}

export default defineConfig({
  define: {
    __APP_BUILD_INFO__: JSON.stringify(resolveBuildInfo())
  },
  plugins: [
    react(),
    mathliveFontsPlugin(),
    socraticChatProxyPlugin(),
    socraticSyncMockPlugin(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'pwa-192x192.png', 'pwa-512x512.png'],
      manifest: {
        name: 'SocraticCalc — 数理防剧透解题助手',
        short_name: 'SocraticCalc',
        description: '大一高等数学与线性代数苏格拉底防剧透解题与真题复盘助手',
        theme_color: '#a65d37',
        background_color: '#FAF7F2',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        icons: [
          {
            src: '/favicon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any'
          },
          {
            src: '/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: '/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable'
          }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,ico,png,svg,woff2}'],
        globIgnores: [
          '**/*.{ttf,otf,woff,wav,mp3,ogg}',
          '**/pdf.worker*.mjs',
          '**/mathlive-fonts/**',
          '**/vendor-mathlive-*.js',
          '**/vendor-pdfjs-*.js',
          '**/renderStudyGuide-*.js'
        ],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            urlPattern: /\/mathlive-fonts\/.+\.woff2$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'socratic-mathlive-fonts-v1',
              expiration: {
                maxEntries: 40,
                maxAgeSeconds: 60 * 60 * 24 * 90
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          {
            urlPattern: /\/assets\/(?:pdf\.worker.*|vendor-mathlive-.*|vendor-pdfjs-.*|renderStudyGuide-.*)\.(?:js|mjs)$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'socratic-heavy-chunks-v1',
              expiration: {
                maxEntries: 16,
                maxAgeSeconds: 60 * 60 * 24 * 30
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          }
        ]
      }
    })
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, '/');
          const nmIndex = norm.lastIndexOf('/node_modules/');
          if (nmIndex === -1) return undefined;

          const subPath = norm.slice(nmIndex + '/node_modules/'.length);
          const pkg = subPath.startsWith('@')
            ? subPath.split('/').slice(0, 2).join('/')
            : subPath.split('/')[0];

          if (pkg === 'dexie') {
            return 'vendor-dexie';
          }
          if (pkg === 'katex') {
            return 'vendor-katex';
          }
          if (pkg === 'pdfjs-dist') {
            return 'vendor-pdfjs';
          }
          if (pkg === 'mathlive') {
            return 'vendor-mathlive';
          }
          if (pkg === 'react' || pkg === 'react-dom' || pkg === 'scheduler') {
            return 'vendor-react';
          }
          if (
            pkg === 'react-markdown' ||
            pkg === 'unified' ||
            pkg === 'property-information' ||
            pkg === 'zwitch' ||
            pkg.startsWith('remark-') ||
            pkg.startsWith('rehype-') ||
            pkg.startsWith('mdast-') ||
            pkg.startsWith('hast-') ||
            pkg.startsWith('micromark') ||
            pkg.startsWith('unist-') ||
            pkg.startsWith('vfile') ||
            pkg.startsWith('character-entities')
          ) {
            return 'vendor-markdown';
          }
          return undefined;
        }
      }
    }
  }
});
