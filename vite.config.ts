import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const MAX_BODY_BYTES = 10 * 1024 * 1024;
const ALLOWED_ROLES = new Set(['system', 'user', 'assistant', 'tool']);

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

function isValidContentPart(part: unknown): boolean {
  if (!part || typeof part !== 'object') return false;
  const candidate = part as Record<string, unknown>;
  if (candidate.type === 'text') {
    return typeof candidate.text === 'string';
  }
  if (candidate.type === 'image_url') {
    if (!candidate.image_url || typeof candidate.image_url !== 'object') return false;
    const img = candidate.image_url as Record<string, unknown>;
    if (typeof img.url !== 'string' || img.url.trim().length === 0) return false;
    if (
      img.detail !== undefined &&
      img.detail !== 'auto' &&
      img.detail !== 'low' &&
      img.detail !== 'high'
    ) {
      return false;
    }
    return true;
  }
  return false;
}

function isValidMessage(item: unknown): boolean {
  if (!item || typeof item !== 'object') return false;
  const msg = item as Record<string, unknown>;
  if (typeof msg.role !== 'string' || !ALLOWED_ROLES.has(msg.role)) {
    return false;
  }
  if (typeof msg.content === 'string') {
    return true;
  }
  if (Array.isArray(msg.content) && msg.content.length > 0) {
    return msg.content.every(isValidContentPart);
  }
  return false;
}

function normalizeChatCompletionsUrl(rawBaseUrl: string): string | null {
  const trimmed = rawBaseUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  return trimmed.endsWith('/chat/completions') ? trimmed : `${trimmed}/chat/completions`;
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
 * 本地开发专用 OpenAI 兼容转发中间件（与根目录 api/chat.ts 保持完全一致行为）
 */
function socraticChatProxyPlugin(): Plugin {
  return {
    name: 'socratic-chat-proxy',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const pathname = (req.url || '').split('?')[0];
        if (pathname !== '/api/chat') {
          next();
          return;
        }

        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          res.end();
          return;
        }

        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'Method Not Allowed. Use POST /api/chat.' });
          return;
        }

        let body: Record<string, unknown>;
        try {
          const raw = await readRawBodyWithLimit(req);
          body = raw.trim() ? (JSON.parse(raw) as Record<string, unknown>) : {};
        } catch (err) {
          if (err instanceof PayloadTooLargeError) {
            sendJson(res, 413, { error: err.message });
            return;
          }
          sendJson(res, 400, { error: 'Invalid JSON request body.' });
          return;
        }

        if (typeof body.baseUrl !== 'string') {
          sendJson(res, 400, { error: 'Missing required field: baseUrl.' });
          return;
        }

        const targetUrl = normalizeChatCompletionsUrl(body.baseUrl);
        if (!targetUrl) {
          sendJson(res, 400, { error: 'Invalid baseUrl. Must be an http or https URL.' });
          return;
        }

        if (typeof body.model !== 'string' || body.model.trim().length === 0) {
          sendJson(res, 400, { error: 'Missing required field: model.' });
          return;
        }

        if (!Array.isArray(body.messages) || body.messages.length === 0) {
          sendJson(res, 400, { error: 'Field messages must be a non-empty array.' });
          return;
        }

        if (!body.messages.every(isValidMessage)) {
          sendJson(res, 400, {
            error:
              'Each message must include a valid role and string or multimodal content array.'
          });
          return;
        }

        const upstreamPayload: Record<string, unknown> = {
          model: body.model.trim(),
          messages: body.messages
        };

        if (typeof body.temperature === 'number') {
          upstreamPayload.temperature = body.temperature;
        }
        if (typeof body.max_tokens === 'number') {
          upstreamPayload.max_tokens = body.max_tokens;
        }
        if (typeof body.top_p === 'number') upstreamPayload.top_p = body.top_p;
        if (typeof body.stream === 'boolean') upstreamPayload.stream = body.stream;
        if (body.response_format !== undefined) {
          upstreamPayload.response_format = body.response_format;
        }

        const headers: Record<string, string> = {
          'Content-Type': 'application/json'
        };
        if (body.stream === true) {
          headers.Accept = 'text/event-stream, application/json';
        }
        if (typeof body.apiKey === 'string' && body.apiKey.trim().length > 0) {
          headers.Authorization = `Bearer ${body.apiKey.trim()}`;
        }

        const upstreamAbort = new AbortController();
        const onClientClose = () => {
          if (!res.writableEnded) {
            upstreamAbort.abort();
          }
        };
        req.on('close', onClientClose);

        try {
          const upstreamResponse = await fetch(targetUrl, {
            method: 'POST',
            headers,
            body: JSON.stringify(upstreamPayload),
            signal: upstreamAbort.signal
          });

          const rawContentType = upstreamResponse.headers.get('content-type') || '';
          const isSseResponse =
            upstreamResponse.ok &&
            rawContentType.toLowerCase().includes('text/event-stream');
          const flushableRes = res as ServerResponse & { flush?: () => void };

          if (isSseResponse) {
            res.statusCode = upstreamResponse.status;
            res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache, no-transform');
            res.setHeader('Connection', 'keep-alive');
            res.setHeader('X-Accel-Buffering', 'no');
            res.flushHeaders();

            if (upstreamResponse.body) {
              const reader = upstreamResponse.body.getReader();
              try {
                while (true) {
                  const { done, value } = await reader.read();
                  if (done) break;
                  if (value && value.byteLength > 0) {
                    res.write(Buffer.from(value));
                    flushableRes.flush?.();
                  }
                }
              } finally {
                reader.releaseLock();
              }
              if (!res.writableEnded) {
                res.end();
              }
              return;
            }

            const fallbackSse = await upstreamResponse.text();
            if (!res.writableEnded) {
              res.end(fallbackSse);
            }
            return;
          }

          // 非 2xx 错误状态码，或上游忽略 stream: true 返回普通 JSON：原样透传状态码、Content-Type 与正文
          const contentType = rawContentType || 'application/json; charset=utf-8';
          res.statusCode = upstreamResponse.status;
          res.setHeader('Content-Type', contentType);
          res.setHeader('Cache-Control', 'no-store');

          if (upstreamResponse.body) {
            const reader = upstreamResponse.body.getReader();
            try {
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value && value.byteLength > 0) {
                  res.write(Buffer.from(value));
                }
              }
            } finally {
              reader.releaseLock();
            }
            if (!res.writableEnded) {
              res.end();
            }
            return;
          }

          const fallbackText = await upstreamResponse.text();
          res.end(fallbackText);
        } catch (error) {
          if (upstreamAbort.signal.aborted || res.headersSent) {
            if (!res.writableEnded) {
              res.end();
            }
            return;
          }
          const message =
            error instanceof Error ? error.message : 'Upstream network request failed.';
          sendJson(res, 502, { error: `上游模型接口转发失败：${message}` });
        } finally {
          req.off('close', onClientClose);
        }
      });
    }
  };
}

export default defineConfig({
  plugins: [
    react(),
    socraticChatProxyPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'pwa-192x192.png', 'pwa-512x512.png'],
      manifest: {
        name: 'SocraticCalc — 数理防剧透解题助手',
        short_name: 'SocraticCalc',
        description: '大一高等数学与线性代数苏格拉底防剧透解题与真题复盘助手',
        theme_color: '#4f46e5',
        background_color: '#f8fafc',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        icons: [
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
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        navigateFallbackDenylist: [/^\/api\//]
      }
    })
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, '/');
          if (norm.includes('/node_modules/dexie/')) {
            return 'vendor-dexie';
          }
          if (norm.includes('/node_modules/katex/')) {
            return 'vendor-katex';
          }
          if (norm.includes('/node_modules/pdfjs-dist/')) {
            return 'vendor-pdfjs';
          }
          return undefined;
        }
      }
    }
  }
});
