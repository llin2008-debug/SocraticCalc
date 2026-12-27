/**
 * Cloudflare Pages Function: POST /api/sync/push
 * - 客户端推送批量 AES-256-GCM 密文记录
 * - 原子 seq 分配：绝不信任客户端 seq，通过单次 D1 batch 事务串行递增 sync_vaults.current_seq 并写入 sync_records
 */

import {
  extractAuthToken,
  isValidEnvelopeFields,
  isValidRecordId,
  isValidSyncDomain,
  MAX_SYNC_PUSH_BATCH,
  MAX_SYNC_PUSH_BODY_BYTES,
  MAX_SYNC_RECORD_CIPHERTEXT_BYTES,
  readBoundedJsonBody,
  syncDbUnboundResponse,
  syncJsonResponse,
  syncOptionsResponse,
  verifyOrCreateVault,
  type CfSyncPagesContext,
  type D1PreparedStatementLike
} from '../../../src/lib/sync/serverShared';

interface IncomingPushItem {
  domain: string;
  recordId: string;
  updatedAt: string;
  deleted: boolean;
  envelope: {
    v: 1;
    alg: 'AES-GCM';
    enc: 'raw' | 'gzip';
    iv: string;
    ciphertext: string;
  };
}

export function onRequestOptions(context?: CfSyncPagesContext): Response {
  return syncOptionsResponse(context?.request);
}

export async function onRequestPost(
  context: CfSyncPagesContext
): Promise<Response> {
  const { request, env } = context;
  if (!env?.SYNC_DB) {
    return syncDbUnboundResponse(request);
  }

  const parsedBody = await readBoundedJsonBody(request, MAX_SYNC_PUSH_BODY_BYTES);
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
  const authToken = extractAuthToken(request);

  const auth = await verifyOrCreateVault(env.SYNC_DB, vaultId, authToken, {
    createIfMissing: true
  });
  if (!auth.ok) {
    return syncJsonResponse({ ok: false, error: auth.error }, auth.status, request);
  }

  if (!Array.isArray(obj.items)) {
    return syncJsonResponse({ ok: false, error: '缺少 items 同步记录数组。' }, 400, request);
  }
  if (obj.items.length === 0) {
    return syncJsonResponse(
      { ok: true, latestSeq: auth.currentSeq, acceptedCount: 0 },
      200,
      request
    );
  }
  if (obj.items.length > MAX_SYNC_PUSH_BATCH) {
    return syncJsonResponse(
      { ok: false, error: `单次推送上限为 ${MAX_SYNC_PUSH_BATCH} 条记录。` },
      400,
      request
    );
  }

  const validatedItems: IncomingPushItem[] = [];
  for (let i = 0; i < obj.items.length; i += 1) {
    const raw = obj.items[i];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return syncJsonResponse({ ok: false, error: `items[${i}] 格式无效。` }, 400, request);
    }
    const item = raw as Record<string, unknown>;
    if (!isValidSyncDomain(item.domain) || !isValidRecordId(item.recordId)) {
      return syncJsonResponse(
        { ok: false, error: `items[${i}] 缺少合法的 domain 或 recordId。` },
        400,
        request
      );
    }
    if (!isValidEnvelopeFields(item.envelope)) {
      return syncJsonResponse(
        { ok: false, error: `items[${i}] 缺少合法的 AES-GCM 密文信封。` },
        400,
        request
      );
    }
    if (item.envelope.ciphertext.length > MAX_SYNC_RECORD_CIPHERTEXT_BYTES) {
      return syncJsonResponse(
        {
          ok: false,
          error: `items[${i}] 单条密文超过 ${Math.round(MAX_SYNC_RECORD_CIPHERTEXT_BYTES / 1024)} KB 上限。`
        },
        413,
        request
      );
    }
    const updatedAt =
      typeof item.updatedAt === 'string' && item.updatedAt.trim()
        ? item.updatedAt.trim().slice(0, 64)
        : new Date().toISOString();

    validatedItems.push({
      domain: item.domain,
      recordId: item.recordId.trim(),
      updatedAt,
      deleted: item.deleted === true,
      envelope: item.envelope
    });
  }

  // 在单次 D1 batch 事务中逐条原子递增 sync_vaults.current_seq 并落库，彻底杜绝并发跳号或漏拉
  const nowIso = new Date().toISOString();
  const statements: D1PreparedStatementLike[] = [];

  for (const item of validatedItems) {
    statements.push(
      env.SYNC_DB.prepare(
        'UPDATE sync_vaults SET current_seq = current_seq + 1, updated_at = ? WHERE vault_id = ? AND auth_token_hash = ?'
      ).bind(nowIso, auth.vaultId, auth.authHash)
    );
    statements.push(
      env.SYNC_DB.prepare(
        `INSERT INTO sync_records (vault_id, domain, record_id, seq, updated_at, deleted, iv, enc, ciphertext)
         VALUES (?, ?, ?, (SELECT current_seq FROM sync_vaults WHERE vault_id = ?), ?, ?, ?, ?, ?)
         ON CONFLICT(vault_id, domain, record_id) DO UPDATE SET
           seq = excluded.seq,
           updated_at = excluded.updated_at,
           deleted = excluded.deleted,
           iv = excluded.iv,
           enc = excluded.enc,
           ciphertext = excluded.ciphertext`
      ).bind(
        auth.vaultId,
        item.domain,
        item.recordId,
        auth.vaultId,
        item.updatedAt,
        item.deleted ? 1 : 0,
        item.envelope.iv,
        item.envelope.enc,
        item.envelope.ciphertext
      )
    );
  }

  statements.push(
    env.SYNC_DB.prepare(
      'SELECT current_seq FROM sync_vaults WHERE vault_id = ?'
    ).bind(auth.vaultId)
  );

  try {
    const batchResults = await env.SYNC_DB.batch<{ current_seq?: number }>(
      statements
    );
    const tail = batchResults[batchResults.length - 1];
    const latestSeq = Number(tail?.results?.[0]?.current_seq ?? auth.currentSeq);

    return syncJsonResponse(
      {
        ok: true,
        latestSeq,
        acceptedCount: validatedItems.length
      },
      200,
      request
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'D1 写入失败';
    return syncJsonResponse(
      { ok: false, error: `同步写入失败：${msg}` },
      500,
      request
    );
  }
}
