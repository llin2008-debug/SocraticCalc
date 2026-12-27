/**
 * Cloudflare Pages Functions 同步端点共享协议与 D1 抽象（严格零 Node.js 专用 API）
 * - 鉴权仅使用单次轻量 Web Crypto SHA-256（< 1ms CPU，严禁在服务端执行 PBKDF2）
 * - CORS 显式兼容 Web、Preview 域名及 Android Capacitor（https://localhost / capacitor://localhost）
 */

import type { SyncDomain, SyncEncoding } from '../../types/sync';

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  run(): Promise<{ success?: boolean; meta?: Record<string, unknown> }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch<T = Record<string, unknown>>(
    statements: D1PreparedStatementLike[]
  ): Promise<Array<{ results?: T[]; success?: boolean }>>;
}

export interface SyncEnv {
  SYNC_DB?: D1DatabaseLike;
}

export interface CfSyncPagesContext {
  request: Request;
  env?: SyncEnv;
}

export const ALLOWED_SYNC_DOMAINS = new Set<SyncDomain>([
  'coach_state',
  'coach_journal',
  'coach_thread',
  'mistake',
  'mistake_meta',
  'flashcard',
  'study_plan',
  'session',
  'memory',
  'rag_doc',
  'plugin',
  'study_guide',
  'profile',
  'asset'
]);

export const MAX_SYNC_PUSH_BATCH = 60;
export const MAX_SYNC_PUSH_BODY_BYTES = 4 * 1024 * 1024;
export const MAX_SYNC_RECORD_CIPHERTEXT_BYTES = 512 * 1024;
export const MAX_SYNC_BLOB_CIPHERTEXT_BYTES = 2 * 1024 * 1024;
export const DEFAULT_SYNC_PULL_LIMIT = 100;
export const MAX_SYNC_PULL_LIMIT = 200;

const EXPLICIT_CORS_ORIGINS = new Set<string>([
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
  'ionic://localhost',
  'https://socraticcalc.xyz'
]);

export function resolveSyncCorsOrigin(request?: Request): string {
  const origin = request?.headers.get('origin')?.trim() ?? '';
  if (!origin) return '*';
  if (EXPLICIT_CORS_ORIGINS.has(origin)) return origin;
  if (
    /^http:\/\/(?:localhost|127\.0\.0\.1):\d{2,5}$/.test(origin) ||
    /^https:\/\/[a-z0-9-]+\.socraticcalc\.pages\.dev$/i.test(origin) ||
    /^https:\/\/socraticcalc\.pages\.dev$/i.test(origin)
  ) {
    return origin;
  }
  return '*';
}

export function buildSyncCorsHeaders(request?: Request): Record<string, string> {
  const allowOrigin = resolveSyncCorsOrigin(request);
  const headers: Record<string, string> = {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, X-Sync-Vault, X-Sync-Auth',
    'Access-Control-Max-Age': '86400'
  };
  if (allowOrigin !== '*') {
    headers.Vary = 'Origin';
  }
  return headers;
}

export function syncJsonResponse(
  data: unknown,
  status: number,
  request?: Request
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...buildSyncCorsHeaders(request),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

export function syncOptionsResponse(request?: Request): Response {
  return new Response(null, {
    status: 204,
    headers: buildSyncCorsHeaders(request)
  });
}

export function syncDbUnboundResponse(request?: Request): Response {
  return syncJsonResponse(
    {
      ok: false,
      code: 'SYNC_DB_UNBOUND',
      error:
        '当前环境尚未绑定 Cloudflare D1 数据库（SYNC_DB），请先在控制台绑定后再启用云端同步。'
    },
    503,
    request
  );
}

export function isValidVaultId(raw: unknown): raw is string {
  return typeof raw === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(raw.trim());
}

export function isValidRecordId(raw: unknown): raw is string {
  return (
    typeof raw === 'string' &&
    raw.trim().length > 0 &&
    raw.trim().length <= 160
  );
}

export function isValidSyncDomain(raw: unknown): raw is SyncDomain {
  return typeof raw === 'string' && ALLOWED_SYNC_DOMAINS.has(raw as SyncDomain);
}

export function isValidSyncEncoding(raw: unknown): raw is SyncEncoding {
  return raw === 'raw' || raw === 'gzip';
}

export function isValidEnvelopeFields(raw: unknown): raw is {
  v: 1;
  alg: 'AES-GCM';
  enc: SyncEncoding;
  iv: string;
  ciphertext: string;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const env = raw as Record<string, unknown>;
  return (
    env.v === 1 &&
    env.alg === 'AES-GCM' &&
    isValidSyncEncoding(env.enc) &&
    typeof env.iv === 'string' &&
    env.iv.length >= 12 &&
    env.iv.length <= 64 &&
    typeof env.ciphertext === 'string' &&
    env.ciphertext.length > 0
  );
}

export function extractAuthToken(request: Request): string {
  const headerToken = request.headers.get('x-sync-auth')?.trim();
  if (headerToken) return headerToken;
  const authHeader = request.headers.get('authorization')?.trim() ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  return match ? match[1].trim() : '';
}

function bytesToBase64UrlWeb(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

/**
 * 服务端单次轻量 SHA-256 鉴权哈希（与 src/lib/sync/crypto.ts 的 hashSyncAuthToken 完全一致）
 */
export async function computeServerAuthTokenHash(
  authToken: string
): Promise<string> {
  const bytes = new TextEncoder().encode(
    `socraticcalc-sync-auth-hash-v1:${authToken}`
  );
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return bytesToBase64UrlWeb(new Uint8Array(digest));
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function readBoundedJsonBody(
  request: Request,
  maxBytes: number
): Promise<{ ok: true; data: unknown } | { ok: false; status: number; error: string }> {
  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return {
      ok: false,
      status: 413,
      error: `请求体超过大小限制（上限 ${Math.round(maxBytes / 1024)} KB）。`
    };
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return { ok: false, status: 400, error: '无法读取请求体内容。' };
  }

  const byteLen = new TextEncoder().encode(rawText).byteLength;
  if (byteLen > maxBytes) {
    return {
      ok: false,
      status: 413,
      error: `请求体超过大小限制（上限 ${Math.round(maxBytes / 1024)} KB）。`
    };
  }

  try {
    return { ok: true, data: JSON.parse(rawText) };
  } catch {
    return { ok: false, status: 400, error: '请求体不是有效的 JSON。' };
  }
}

export interface VaultAuthCheckResult {
  ok: true;
  vaultId: string;
  authHash: string;
  existed: boolean;
  currentSeq: number;
}

export async function verifyOrCreateVault(
  db: D1DatabaseLike,
  vaultId: string,
  authToken: string,
  options: { createIfMissing: boolean }
): Promise<VaultAuthCheckResult | { ok: false; status: number; error: string }> {
  if (!isValidVaultId(vaultId)) {
    return { ok: false, status: 400, error: '无效的 vaultId 格式。' };
  }
  if (!authToken || authToken.length < 16 || authToken.length > 256) {
    return { ok: false, status: 401, error: '缺少或无效的同步鉴权令牌。' };
  }

  const authHash = await computeServerAuthTokenHash(authToken);
  const nowIso = new Date().toISOString();

  let row = await db
    .prepare(
      'SELECT auth_token_hash, current_seq FROM sync_vaults WHERE vault_id = ?'
    )
    .bind(vaultId)
    .first<{ auth_token_hash?: string; current_seq?: number }>();

  if (!row) {
    if (!options.createIfMissing) {
      return {
        ok: true,
        vaultId,
        authHash,
        existed: false,
        currentSeq: 0
      };
    }
    await db
      .prepare(
        'INSERT OR IGNORE INTO sync_vaults (vault_id, auth_token_hash, current_seq, updated_at) VALUES (?, ?, 0, ?)'
      )
      .bind(vaultId, authHash, nowIso)
      .run();

    row = await db
      .prepare(
        'SELECT auth_token_hash, current_seq FROM sync_vaults WHERE vault_id = ?'
      )
      .bind(vaultId)
      .first<{ auth_token_hash?: string; current_seq?: number }>();
  }

  if (!row || typeof row.auth_token_hash !== 'string') {
    return { ok: false, status: 500, error: '无法初始化同步 Vault 记录。' };
  }

  if (!constantTimeEqual(row.auth_token_hash, authHash)) {
    return {
      ok: false,
      status: 401,
      error: '同步口令鉴权失败，请检查两端恢复码是否一致。'
    };
  }

  return {
    ok: true,
    vaultId,
    authHash,
    existed: true,
    currentSeq: Number(row.current_seq ?? 0)
  };
}
