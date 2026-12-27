/**
 * 零依赖浏览器/Node 原生 Web Crypto 端到端加密（E2EE）模块
 * - 算法：PBKDF2-SHA256 派生 AES-256-GCM 密钥 + HMAC-SHA256 派生服务端鉴权令牌 + 可选 gzip 压缩
 * - 安全红线：encKey 永不离开客户端；加密前强制递归校验载荷不含任何 API Key 或同步密钥
 */

import {
  FORBIDDEN_SYNC_SECRET_KEYS,
  type DerivedSyncCredentials,
  type EncryptedSyncEnvelope,
  type SyncEncoding
} from '../../types/sync';

const BASE32_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DEFAULT_PBKDF2_ITERATIONS = 100_000;
const COMPRESS_MIN_BYTES = 512;
const PAIRING_HASH_PREFIX = '#sync=';

const FORBIDDEN_KEY_SET = new Set<string>(
  FORBIDDEN_SYNC_SECRET_KEYS.map((k) => k.toLowerCase())
);

function getCryptoApi(): Crypto {
  if (typeof globalThis.crypto === 'undefined' || !globalThis.crypto.subtle) {
    throw new Error('当前运行环境不支持 Web Crypto API，无法启用端到端加密同步。');
  }
  return globalThis.crypto;
}

/** 构造独立 ArrayBuffer 支撑的 Uint8Array，彻底兼容 TypeScript 5.8 严格 BufferSource 类型检查 */
function toOwnedBytes(view: Uint8Array): Uint8Array<ArrayBuffer> {
  const buf = new ArrayBuffer(view.byteLength);
  const out = new Uint8Array(buf);
  out.set(view);
  return out;
}

function utf8Encode(text: string): Uint8Array<ArrayBuffer> {
  return toOwnedBytes(new TextEncoder().encode(text));
}

function utf8Decode(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  const base64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const cleaned = input.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (cleaned.length % 4)) % 4;
  const padded = cleaned + '='.repeat(padLen);

  if (typeof atob === 'function') {
    const binary = atob(padded);
    const out = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }

  const nodeBuf = Buffer.from(padded, 'base64');
  return toOwnedBytes(new Uint8Array(nodeBuf.buffer, nodeBuf.byteOffset, nodeBuf.byteLength));
}

/**
 * 生成 120-bit 高熵可读同步恢复口令（格式：6 组 4 字符，避开易混淆字符 0/O/1/I）
 */
export function generateSyncSecret(): string {
  const cryptoApi = getCryptoApi();
  const randomBytes = new Uint8Array(24);
  cryptoApi.getRandomValues(randomBytes);
  const chars: string[] = [];
  for (let i = 0; i < 24; i += 1) {
    chars.push(BASE32_ALPHABET[randomBytes[i] % BASE32_ALPHABET.length]);
  }
  const groups: string[] = [];
  for (let i = 0; i < 24; i += 4) {
    groups.push(chars.slice(i, i + 4).join(''));
  }
  return groups.join('-');
}

/**
 * 归一化用户输入的同步恢复口令（去空白与连字符并转大写；至少 12 个有效字符）
 */
export function normalizeSyncSecret(raw: string): string {
  const compact = raw.replace(/[\s\-_]+/g, '').toUpperCase();
  if (compact.length < 12) {
    throw new Error('同步口令长度不足（至少需要 12 位有效字符），请使用生成的恢复码。');
  }
  return compact;
}

async function sha256Base64Url(text: string): Promise<string> {
  const cryptoApi = getCryptoApi();
  const digest = await cryptoApi.subtle.digest('SHA-256', utf8Encode(text));
  return bytesToBase64Url(new Uint8Array(digest));
}

async function hmacSha256Base64Url(
  secretText: string,
  messageText: string
): Promise<string> {
  const cryptoApi = getCryptoApi();
  const hmacKey = await cryptoApi.subtle.importKey(
    'raw',
    utf8Encode(secretText),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await cryptoApi.subtle.sign(
    'HMAC',
    hmacKey,
    utf8Encode(messageText)
  );
  return bytesToBase64Url(new Uint8Array(sig));
}

/**
 * 服务端与客户端共用的单次轻量 SHA-256 鉴权哈希（严禁在 Cloudflare Functions 中跑 PBKDF2）
 */
export async function hashSyncAuthToken(authToken: string): Promise<string> {
  return sha256Base64Url(`socraticcalc-sync-auth-hash-v1:${authToken}`);
}

/**
 * 从 Sync Secret 确定性派生匿名 vaultId、鉴权 authToken/authTokenHash 与本地专用 AES-256-GCM 密钥
 */
export async function deriveSyncCredentials(
  rawSecret: string,
  options: { iterations?: number } = {}
): Promise<DerivedSyncCredentials> {
  const cryptoApi = getCryptoApi();
  const normalized = normalizeSyncSecret(rawSecret);
  const iterations = Math.max(
    10_000,
    options.iterations ?? DEFAULT_PBKDF2_ITERATIONS
  );

  const [vaultDigest, authToken, baseKey] = await Promise.all([
    sha256Base64Url(`socraticcalc-sync-vault-v1:${normalized}`),
    hmacSha256Base64Url(normalized, 'socraticcalc-sync-auth-v1'),
    cryptoApi.subtle.importKey(
      'raw',
      utf8Encode(normalized),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    )
  ]);

  const [authTokenHash, encKey] = await Promise.all([
    hashSyncAuthToken(authToken),
    cryptoApi.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: utf8Encode('socraticcalc-sync-aes-gcm-salt-v1'),
        iterations,
        hash: 'SHA-256'
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    )
  ]);

  return {
    vaultId: vaultDigest.slice(0, 32),
    authToken,
    authTokenHash,
    encKey
  };
}

/**
 * 递归校验待加密同步对象：禁止任何带非空值的 API Key / 同步口令字段进入云端密文
 */
export function assertNoForbiddenSecrets(
  value: unknown,
  pathPrefix = '$'
): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertNoForbiddenSecrets(value[i], `${pathPrefix}[${i}]`);
    }
    return;
  }
  const obj = value as Record<string, unknown>;
  for (const [key, val] of Object.entries(obj)) {
    if (
      FORBIDDEN_KEY_SET.has(key.toLowerCase()) &&
      typeof val === 'string' &&
      val.trim().length > 0
    ) {
      throw new Error(
        `同步安全拦截：禁止将敏感密钥字段 ${pathPrefix}.${key} 写入同步载荷`
      );
    }
    if (val && typeof val === 'object') {
      assertNoForbiddenSecrets(val, `${pathPrefix}.${key}`);
    }
  }
}

async function gzipBytes(input: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer> | null> {
  if (typeof CompressionStream !== 'function') return null;
  try {
    const stream = new Blob([input])
      .stream()
      .pipeThrough(new CompressionStream('gzip'));
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

async function gunzipBytes(input: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('当前环境缺少 DecompressionStream，无法解压同步数据。');
  }
  const stream = new Blob([input])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'));
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * 加密任意二进制字节块（严格遵循：先可选 gzip 压缩，再 AES-256-GCM 加密；< 512 B 自动跳过压缩）
 */
export async function encryptSyncBytes(
  rawBytes: Uint8Array,
  encKey: CryptoKey,
  options: { compress?: boolean } = {}
): Promise<EncryptedSyncEnvelope> {
  const cryptoApi = getCryptoApi();
  let plain = toOwnedBytes(rawBytes);
  let enc: SyncEncoding = 'raw';

  if (options.compress && plain.byteLength >= COMPRESS_MIN_BYTES) {
    const gz = await gzipBytes(plain);
    if (gz && gz.byteLength < plain.byteLength) {
      plain = gz;
      enc = 'gzip';
    }
  }

  const iv = new Uint8Array(new ArrayBuffer(12));
  cryptoApi.getRandomValues(iv);

  const cipherBuf = await cryptoApi.subtle.encrypt(
    { name: 'AES-GCM', iv },
    encKey,
    plain
  );

  return {
    v: 1,
    alg: 'AES-GCM',
    enc,
    iv: bytesToBase64Url(iv),
    ciphertext: bytesToBase64Url(new Uint8Array(cipherBuf))
  };
}

/**
 * 解密二进制密文信封（严格遵循：先 AES-256-GCM 解密，再按 enc 标记决定是否 gunzip）
 */
export async function decryptSyncBytes(
  envelope: EncryptedSyncEnvelope,
  encKey: CryptoKey
): Promise<Uint8Array<ArrayBuffer>> {
  if (
    !envelope ||
    envelope.v !== 1 ||
    envelope.alg !== 'AES-GCM' ||
    (envelope.enc !== 'raw' && envelope.enc !== 'gzip') ||
    !envelope.iv ||
    !envelope.ciphertext
  ) {
    throw new Error('无效的同步密文信封格式。');
  }
  const cryptoApi = getCryptoApi();
  const iv = base64UrlToBytes(envelope.iv);
  const cipherBytes = base64UrlToBytes(envelope.ciphertext);

  const plainBuf = await cryptoApi.subtle.decrypt(
    { name: 'AES-GCM', iv },
    encKey,
    cipherBytes
  );
  const plainBytes = new Uint8Array(plainBuf);
  if (envelope.enc === 'gzip') {
    return gunzipBytes(plainBytes);
  }
  return plainBytes;
}

/**
 * 加密结构化 JSON 同步载荷（强制先过 API Key 防泄漏检查，支持自动 gzip 压缩）
 */
export async function encryptSyncPayload(
  payload: unknown,
  encKey: CryptoKey,
  options: { compress?: boolean } = {}
): Promise<EncryptedSyncEnvelope> {
  assertNoForbiddenSecrets(payload);
  const jsonBytes = utf8Encode(JSON.stringify(payload));
  return encryptSyncBytes(jsonBytes, encKey, {
    compress: options.compress ?? true
  });
}

/**
 * 解密结构化 JSON 同步载荷
 */
export async function decryptSyncPayload<T>(
  envelope: EncryptedSyncEnvelope,
  encKey: CryptoKey
): Promise<T> {
  const bytes = await decryptSyncBytes(envelope, encKey);
  return JSON.parse(utf8Decode(bytes)) as T;
}

export interface SyncPairingPayload {
  secret: string;
  endpointBase?: string;
}

/**
 * 生成仅存在于 URL #fragment 中的配对片段（浏览器规范保证 #fragment 绝不会发送到服务端）
 */
export function buildSyncPairingFragment(payload: SyncPairingPayload): string {
  const normalized = normalizeSyncSecret(payload.secret);
  const clean: Record<string, string> = { s: normalized };
  if (payload.endpointBase && payload.endpointBase.trim()) {
    clean.e = payload.endpointBase.trim();
  }
  return `${PAIRING_HASH_PREFIX}${bytesToBase64Url(utf8Encode(JSON.stringify(clean)))}`;
}

/**
 * 解析配对链接或 #sync=... 片段
 */
export function parseSyncPairingFragment(
  rawUrlOrFragment: string
): SyncPairingPayload | null {
  const idx = rawUrlOrFragment.indexOf(PAIRING_HASH_PREFIX);
  if (idx === -1) return null;
  const encoded = rawUrlOrFragment
    .slice(idx + PAIRING_HASH_PREFIX.length)
    .split(/[&#?\s]/)[0];
  if (!encoded) return null;
  try {
    const parsed = JSON.parse(utf8Decode(base64UrlToBytes(encoded))) as Record<
      string,
      unknown
    >;
    if (typeof parsed.s !== 'string') return null;
    const secret = normalizeSyncSecret(parsed.s);
    const endpointBase =
      typeof parsed.e === 'string' && parsed.e.trim()
        ? parsed.e.trim()
        : undefined;
    return { secret, endpointBase };
  } catch {
    return null;
  }
}
