/**
 * Cloudflare Pages Function: GET /api/sync/pull?vaultId=...&since=0&limit=100
 * - 走复合索引 (vault_id, seq) 精准增量拉取 AES-256-GCM 密文记录
 */

import {
  DEFAULT_SYNC_PULL_LIMIT,
  extractAuthToken,
  MAX_SYNC_PULL_LIMIT,
  syncDbUnboundResponse,
  syncJsonResponse,
  syncOptionsResponse,
  verifyOrCreateVault,
  type CfSyncPagesContext
} from '../../../src/lib/sync/serverShared';

interface PullRow {
  domain: string;
  record_id: string;
  seq: number;
  updated_at: string;
  deleted: number;
  iv: string;
  enc: string;
  ciphertext: string;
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
  const sinceRaw = Number(url.searchParams.get('since') ?? '0');
  const since = Number.isFinite(sinceRaw) && sinceRaw >= 0 ? Math.floor(sinceRaw) : 0;
  const limitRaw = Number(url.searchParams.get('limit') ?? String(DEFAULT_SYNC_PULL_LIMIT));
  const limit = Number.isFinite(limitRaw)
    ? Math.max(1, Math.min(MAX_SYNC_PULL_LIMIT, Math.floor(limitRaw)))
    : DEFAULT_SYNC_PULL_LIMIT;

  const authToken = extractAuthToken(request);
  const auth = await verifyOrCreateVault(env.SYNC_DB, vaultId, authToken, {
    createIfMissing: false
  });
  if (!auth.ok) {
    return syncJsonResponse({ ok: false, error: auth.error }, auth.status, request);
  }

  if (!auth.existed) {
    return syncJsonResponse(
      {
        ok: true,
        latestSeq: 0,
        hasMore: false,
        records: []
      },
      200,
      request
    );
  }

  try {
    // 多取 1 条用于精确判断 hasMore，避免额外 COUNT(*) 查询
    const res = await env.SYNC_DB.prepare(
      `SELECT domain, record_id, seq, updated_at, deleted, iv, enc, ciphertext
       FROM sync_records
       WHERE vault_id = ? AND seq > ?
       ORDER BY seq ASC
       LIMIT ?`
    )
      .bind(auth.vaultId, since, limit + 1)
      .all<PullRow>();

    const allRows = res.results ?? [];
    const hasMore = allRows.length > limit;
    const rows = hasMore ? allRows.slice(0, limit) : allRows;

    const records = rows.map((row) => ({
      domain: row.domain,
      recordId: row.record_id,
      seq: Number(row.seq),
      updatedAt: row.updated_at,
      deleted: Boolean(row.deleted),
      envelope: {
        v: 1 as const,
        alg: 'AES-GCM' as const,
        enc: row.enc === 'gzip' ? ('gzip' as const) : ('raw' as const),
        iv: row.iv,
        ciphertext: row.ciphertext
      }
    }));

    const latestSeq =
      records.length > 0
        ? Math.max(auth.currentSeq, records[records.length - 1].seq)
        : auth.currentSeq;

    return syncJsonResponse(
      {
        ok: true,
        latestSeq,
        hasMore,
        records
      },
      200,
      request
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'D1 读取失败';
    return syncJsonResponse(
      { ok: false, error: `同步拉取失败：${msg}` },
      500,
      request
    );
  }
}
