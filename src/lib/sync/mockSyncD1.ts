/**
 * 轻量内存版 D1DatabaseLike 实现（供 vite.config.ts 本地开发 mock 与 node:test 共同复用）
 * - 完整模拟 SQLite 单写原子 batch 事务、单调递增 current_seq、复合键 upsert 与持久化快照回调
 * - 零 Node.js 专用依赖，可在任意 JS 运行时直接使用
 */

import type {
  D1DatabaseLike,
  D1PreparedStatementLike
} from './serverShared';

export interface MockSyncVaultRow {
  vault_id: string;
  auth_token_hash: string;
  current_seq: number;
  updated_at: string;
}

export interface MockSyncRecordRow {
  vault_id: string;
  domain: string;
  record_id: string;
  seq: number;
  updated_at: string;
  deleted: number;
  iv: string;
  enc: string;
  ciphertext: string;
}

export interface MockSyncBlobRow {
  vault_id: string;
  asset_id: string;
  size_bytes: number;
  iv: string;
  enc: string;
  ciphertext: string;
  created_at: string;
}

export interface MockSyncD1Snapshot {
  vaults: MockSyncVaultRow[];
  records: MockSyncRecordRow[];
  blobs: MockSyncBlobRow[];
}

export interface MockSyncD1Instance extends D1DatabaseLike {
  exportSnapshot: () => MockSyncD1Snapshot;
  getVaultSeq: (vaultId: string) => number;
}

interface BoundMockStatement extends D1PreparedStatementLike {
  readonly sql: string;
  readonly params: unknown[];
}

export function createInMemorySyncD1(options: {
  initial?: Partial<MockSyncD1Snapshot>;
  onPersist?: (snapshot: MockSyncD1Snapshot) => void;
} = {}): MockSyncD1Instance {
  const vaults = new Map<string, MockSyncVaultRow>();
  const records = new Map<string, MockSyncRecordRow>();
  const blobs = new Map<string, MockSyncBlobRow>();

  for (const v of options.initial?.vaults ?? []) {
    vaults.set(v.vault_id, { ...v });
  }
  for (const r of options.initial?.records ?? []) {
    records.set(`${r.vault_id}::${r.domain}::${r.record_id}`, { ...r });
  }
  for (const b of options.initial?.blobs ?? []) {
    blobs.set(`${b.vault_id}::${b.asset_id}`, { ...b });
  }

  // 串行写队列模拟 SQLite 单写锁，保证并发 batch 调用严格原子递增 seq 不跳号不撞号
  let writeChain: Promise<unknown> = Promise.resolve();

  const exportSnapshot = (): MockSyncD1Snapshot => ({
    vaults: Array.from(vaults.values()).map((v) => ({ ...v })),
    records: Array.from(records.values()).map((r) => ({ ...r })),
    blobs: Array.from(blobs.values()).map((b) => ({ ...b }))
  });

  const notifyPersist = () => {
    options.onPersist?.(exportSnapshot());
  };

  function executeSyncStatement(
    sqlRaw: string,
    params: unknown[]
  ): { results: Record<string, unknown>[]; mutated: boolean } {
    const sql = sqlRaw.replace(/\s+/g, ' ').trim();

    if (/^SELECT auth_token_hash, current_seq FROM sync_vaults WHERE vault_id = \?$/i.test(sql)) {
      const vaultId = String(params[0] ?? '');
      const v = vaults.get(vaultId);
      return {
        results: v
          ? [{ auth_token_hash: v.auth_token_hash, current_seq: v.current_seq }]
          : [],
        mutated: false
      };
    }

    if (/^SELECT current_seq FROM sync_vaults WHERE vault_id = \?$/i.test(sql)) {
      const vaultId = String(params[0] ?? '');
      const v = vaults.get(vaultId);
      return {
        results: v ? [{ current_seq: v.current_seq }] : [],
        mutated: false
      };
    }

    if (/^INSERT OR IGNORE INTO sync_vaults/i.test(sql)) {
      const [vaultId, authHash, updatedAt] = params;
      const key = String(vaultId ?? '');
      if (!vaults.has(key)) {
        vaults.set(key, {
          vault_id: key,
          auth_token_hash: String(authHash ?? ''),
          current_seq: 0,
          updated_at: String(updatedAt ?? '')
        });
        return { results: [], mutated: true };
      }
      return { results: [], mutated: false };
    }

    if (/^UPDATE sync_vaults SET current_seq = current_seq \+ 1/i.test(sql)) {
      const [updatedAt, vaultId, authHash] = params;
      const v = vaults.get(String(vaultId ?? ''));
      if (v && v.auth_token_hash === String(authHash ?? '')) {
        v.current_seq += 1;
        v.updated_at = String(updatedAt ?? '');
        return { results: [], mutated: true };
      }
      return { results: [], mutated: false };
    }

    if (/^INSERT INTO sync_records/i.test(sql)) {
      const [
        vaultIdRaw,
        domainRaw,
        recordIdRaw,
        seqVaultIdRaw,
        updatedAtRaw,
        deletedRaw,
        ivRaw,
        encRaw,
        ciphertextRaw
      ] = params;
      const vaultId = String(vaultIdRaw ?? '');
      const domain = String(domainRaw ?? '');
      const recordId = String(recordIdRaw ?? '');
      const seqVault = vaults.get(String(seqVaultIdRaw ?? vaultId));
      const seq = seqVault ? seqVault.current_seq : 0;

      records.set(`${vaultId}::${domain}::${recordId}`, {
        vault_id: vaultId,
        domain,
        record_id: recordId,
        seq,
        updated_at: String(updatedAtRaw ?? ''),
        deleted: Number(deletedRaw ?? 0) ? 1 : 0,
        iv: String(ivRaw ?? ''),
        enc: String(encRaw ?? 'raw'),
        ciphertext: String(ciphertextRaw ?? '')
      });
      return { results: [], mutated: true };
    }

    if (/^SELECT domain, record_id, seq, updated_at, deleted, iv, enc, ciphertext FROM sync_records/i.test(sql)) {
      const vaultId = String(params[0] ?? '');
      const since = Number(params[1] ?? 0);
      const limit = Number(params[2] ?? 100);
      const matched = Array.from(records.values())
        .filter((r) => r.vault_id === vaultId && r.seq > since)
        .sort((a, b) => a.seq - b.seq)
        .slice(0, limit)
        .map((r) => ({ ...r }));
      return { results: matched, mutated: false };
    }

    if (/^SELECT asset_id, size_bytes, iv, enc, ciphertext, created_at FROM sync_blobs/i.test(sql)) {
      const vaultId = String(params[0] ?? '');
      const assetId = String(params[1] ?? '');
      const b = blobs.get(`${vaultId}::${assetId}`);
      return { results: b ? [{ ...b }] : [], mutated: false };
    }

    if (/^INSERT INTO sync_blobs/i.test(sql)) {
      const [vaultIdRaw, assetIdRaw, sizeBytesRaw, ivRaw, encRaw, ciphertextRaw, createdAtRaw] =
        params;
      const key = `${String(vaultIdRaw ?? '')}::${String(assetIdRaw ?? '')}`;
      if (!blobs.has(key)) {
        blobs.set(key, {
          vault_id: String(vaultIdRaw ?? ''),
          asset_id: String(assetIdRaw ?? ''),
          size_bytes: Number(sizeBytesRaw ?? 0),
          iv: String(ivRaw ?? ''),
          enc: String(encRaw ?? 'raw'),
          ciphertext: String(ciphertextRaw ?? ''),
          created_at: String(createdAtRaw ?? '')
        });
        return { results: [], mutated: true };
      }
      return { results: [], mutated: false };
    }

    throw new Error(`MockSyncD1 不支持的 SQL 语句：${sql}`);
  }

  function makeStatement(sql: string, boundParams: unknown[] = []): BoundMockStatement {
    return {
      sql,
      params: boundParams,
      bind(...values: unknown[]) {
        return makeStatement(sql, values);
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const { results } = executeSyncStatement(sql, boundParams);
        if (results.length === 0) return null;
        const row = results[0];
        if (colName) {
          return (row[colName] ?? null) as T | null;
        }
        return row as T;
      },
      async all<T = Record<string, unknown>>(): Promise<{ results?: T[] }> {
        const { results } = executeSyncStatement(sql, boundParams);
        return { results: results as T[] };
      },
      async run(): Promise<{ success?: boolean; meta?: Record<string, unknown> }> {
        const task = writeChain.then(() => {
          const { mutated } = executeSyncStatement(sql, boundParams);
          if (mutated) notifyPersist();
          return { success: true };
        });
        writeChain = task.catch(() => {});
        return task;
      }
    };
  }

  return {
    prepare(query: string) {
      return makeStatement(query, []);
    },
    async batch<T = Record<string, unknown>>(
      statements: D1PreparedStatementLike[]
    ): Promise<Array<{ results?: T[]; success?: boolean }>> {
      const task = writeChain.then(() => {
        const outputs: Array<{ results?: T[]; success?: boolean }> = [];
        let anyMutated = false;
        for (const stmt of statements) {
          const bound = stmt as BoundMockStatement;
          const res = executeSyncStatement(bound.sql, bound.params);
          if (res.mutated) anyMutated = true;
          outputs.push({
            results: res.results as T[],
            success: true
          });
        }
        if (anyMutated) notifyPersist();
        return outputs;
      });
      writeChain = task.catch(() => {});
      return task;
    },
    exportSnapshot,
    getVaultSeq(vaultId: string) {
      return vaults.get(vaultId)?.current_seq ?? 0;
    }
  };
}
