/**
 * Cloudflare Pages Function: GET & POST /api/sync/blob
 * - 不可变图片/切图密文块按需上传与懒拉取
 * - 强制校验单块密文 ≤ 2 MB，防止整本大 PDF 塞入 D1
 */

import {
  extractAuthToken,
  isValidEnvelopeFields,
  isValidRecordId,
  MAX_SYNC_BLOB_CIPHERTEXT_BYTES,
  readBoundedJsonBody,
  syncDbUnboundResponse,
  syncJsonResponse,
  syncOptionsResponse,
  verifyOrCreateVault,
  type CfSyncPagesContext
} from '../../../src/lib/sync/serverShared';

interface BlobRow {
  asset_id: string;
  size_bytes: number;
  iv: string;
  enc: string;
  ciphertext: string;
  created_at: string;
}

export function onRequestOptions(context?: CfSyncPagesContext): Response {
  return syncOptionsResponse(context?.request);
}

export async function onRequestGet(
  context: CfSyncPagesContext
): Promise<Response> {
  const { request, env } = context;
  if (!env?.SYNC_DB) {
    return syncDbUnboundResponse(request);
  }

  const url = new URL(request.url);
  const vaultId =
    url.searchParams.get('vaultId')?.trim() ||
    request.headers.get('x-sync-vault')?.trim() ||
    '';
  const assetId = url.searchParams.get('assetId')?.trim() || '';
  if (!isValidRecordId(assetId)) {
    return syncJsonResponse({ ok: false, error: '缺少合法的 assetId 参数。' }, 400, request);
  }

  const authToken = extractAuthToken(request);
  const auth = await verifyOrCreateVault(env.SYNC_DB, vaultId, authToken, {
    createIfMissing: false
  });
  if (!auth.ok) {
    return syncJsonResponse({ ok: false, error: auth.error }, auth.status, request);
  }
  if (!auth.existed) {
    return syncJsonResponse({ ok: false, error: '未找到对应密文资源。' }, 404, request);
  }

  try {
    const row = await env.SYNC_DB.prepare(
      `SELECT asset_id, size_bytes, iv, enc, ciphertext, created_at
       FROM sync_blobs
       WHERE vault_id = ? AND asset_id = ?`
    )
      .bind(auth.vaultId, assetId)
      .first<BlobRow>();

    if (!row) {
      return syncJsonResponse({ ok: false, error: '未找到对应密文资源。' }, 404, request);
    }

    return syncJsonResponse(
      {
        ok: true,
        assetId: row.asset_id,
        sizeBytes: Number(row.size_bytes),
        createdAt: row.created_at,
        envelope: {
          v: 1 as const,
          alg: 'AES-GCM' as const,
          enc: row.enc === 'gzip' ? ('gzip' as const) : ('raw' as const),
          iv: row.iv,
          ciphertext: row.ciphertext
        }
      },
      200,
      request
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'D1 读取失败';
    return syncJsonResponse(
      { ok: false, error: `密文资源读取失败：${msg}` },
      500,
      request
    );
  }
}

export async function onRequestPost(
  context: CfSyncPagesContext
): Promise<Response> {
  const { request, env } = context;
  if (!env?.SYNC_DB) {
    return syncDbUnboundResponse(request);
  }

  // 允许 2MB ciphertext + 少量 JSON 外壳开销（总请求体上限 2.25 MB）
  const parsedBody = await readBoundedJsonBody(
    request,
    MAX_SYNC_BLOB_CIPHERTEXT_BYTES + 256 * 1024
  );
  if (!parsedBody.ok) {
    return syncJsonResponse({ ok: false, error: parsedBody.error }, parsedBody.status, request);
  }

  const body = parsedBody.data;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return syncJsonResponse({ ok: false, error: '请求体必须是 JSON 对象。' }, 400, request);
  }

  const obj = body as Record<string, unknown>;
  const vaultId =
    (typeof obj.vaultId === 'string' && obj.vaultId.trim()) ||
    request.headers.get('x-sync-vault')?.trim() ||
    '';
  const assetId = typeof obj.assetId === 'string' ? obj.assetId.trim() : '';
  if (!isValidRecordId(assetId)) {
    return syncJsonResponse({ ok: false, error: '缺少合法的 assetId。' }, 400, request);
  }
  if (!isValidEnvelopeFields(obj.envelope)) {
    return syncJsonResponse(
      { ok: false, error: '缺少合法的 AES-GCM 密文信封。' },
      400,
      request
    );
  }
  if (obj.envelope.ciphertext.length > MAX_SYNC_BLOB_CIPHERTEXT_BYTES) {
    return syncJsonResponse(
      {
        ok: false,
        code: 'BLOB_TOO_LARGE',
        error: '单块密文超过 2 MB 上限（整本大 PDF 仅保留在本机，请仅同步压缩后的题目图片）。'
      },
      413,
      request
    );
  }

  const authToken = extractAuthToken(request);
  const auth = await verifyOrCreateVault(env.SYNC_DB, vaultId, authToken, {
    createIfMissing: true
  });
  if (!auth.ok) {
    return syncJsonResponse({ ok: false, error: auth.error }, auth.status, request);
  }

  const sizeBytes =
    typeof obj.sizeBytes === 'number' && Number.isFinite(obj.sizeBytes) && obj.sizeBytes >= 0
      ? Math.floor(obj.sizeBytes)
      : obj.envelope.ciphertext.length;
  const createdAt =
    typeof obj.createdAt === 'string' && obj.createdAt.trim()
      ? obj.createdAt.trim().slice(0, 64)
      : new Date().toISOString();

  try {
    await env.SYNC_DB.prepare(
      `INSERT INTO sync_blobs (vault_id, asset_id, size_bytes, iv, enc, ciphertext, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(vault_id, asset_id) DO NOTHING`
    )
      .bind(
        auth.vaultId,
        assetId,
        sizeBytes,
        obj.envelope.iv,
        obj.envelope.enc,
        obj.envelope.ciphertext,
        createdAt
      )
      .run();

    return syncJsonResponse(
      { ok: true, assetId, sizeBytes },
      200,
      request
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'D1 写入失败';
    return syncJsonResponse(
      { ok: false, error: `密文资源写入失败：${msg}` },
      500,
      request
    );
  }
}
