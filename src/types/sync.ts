/**
 * 移动端 ⇄ PC 端客户端端到端加密（E2EE）增量同步类型定义（v3-personal）
 * - 严格遵守 AGENTS.md §1/§3：云端仅存密文，严禁落盘任何明文学习数据或 API Key
 */

export type SyncDomain =
  | 'coach_state'
  | 'coach_journal'
  | 'coach_thread'
  | 'mistake'
  | 'mistake_meta'
  | 'flashcard'
  | 'study_plan'
  | 'session'
  | 'memory'
  | 'rag_doc'
  | 'plugin'
  | 'study_guide'
  | 'profile'
  | 'asset';

export type SyncAssetsMode = 'on_demand' | 'wifi_only' | 'off';

export type SyncStatusKind =
  | 'disabled'
  | 'idle'
  | 'syncing'
  | 'offline_queued'
  | 'error';

/** 绝不允许进入任何同步载荷的敏感字段名（防止密钥随同步泄漏） */
export const FORBIDDEN_SYNC_SECRET_KEYS: ReadonlyArray<string> = [
  'apiKey',
  'bochaApiKey',
  'tavilyApiKey',
  'syncSecret',
  'encKey',
  'authToken',
  'authTokenHash'
] as const;

export interface SyncConfig {
  enabled: boolean;
  /** 自定义同步端点基址（默认同源 /api/sync） */
  endpointBase?: string;
  /** 由 Sync Secret 单向派生的匿名命名空间 ID */
  vaultId: string;
  /** 本设备稳定标识 */
  deviceId: string;
  /** 已拉取到的最新服务端单调序列号 */
  lastPulledSeq: number;
  lastSyncedAt?: string;
  syncAssetsMode: SyncAssetsMode;
  updatedAt: string;
}

export interface SyncDirtyEntry {
  domain: SyncDomain;
  recordId: string;
  deleted: boolean;
  updatedAt: string;
}

export type SyncEncoding = 'raw' | 'gzip';

/** 客户端加密后的密文信封（先可选 gzip 压缩，再 AES-256-GCM 加密） */
export interface EncryptedSyncEnvelope {
  v: 1;
  alg: 'AES-GCM';
  enc: SyncEncoding;
  /** Base64URL 编码的 12 字节随机 IV */
  iv: string;
  /** Base64URL 编码的密文（含 128-bit GCM AuthTag） */
  ciphertext: string;
}

/** 服务端返回的增量同步记录（密文态） */
export interface RemoteSyncRecord {
  domain: SyncDomain;
  recordId: string;
  seq: number;
  updatedAt: string;
  deleted: boolean;
  envelope: EncryptedSyncEnvelope;
}

/** 客户端推送的单条密文记录 */
export interface SyncPushItem {
  domain: SyncDomain;
  recordId: string;
  updatedAt: string;
  deleted: boolean;
  envelope: EncryptedSyncEnvelope;
}

export interface SyncPushRequest {
  vaultId: string;
  deviceId: string;
  items: SyncPushItem[];
}

export interface SyncPushResponse {
  ok: true;
  latestSeq: number;
  acceptedCount: number;
}

export interface SyncPullResponse {
  ok: true;
  latestSeq: number;
  hasMore: boolean;
  records: RemoteSyncRecord[];
}

/** 软删除墓碑（防止离线旧端同步时让已删除记录复活） */
export interface SyncTombstone {
  domain: SyncDomain;
  recordId: string;
  deletedAt: string;
}

/** 分域合并时的统一记录包装 */
export interface SyncableRecord<T> {
  value: T | null;
  updatedAt: string;
  deleted: boolean;
}

export interface SyncMergeOutcome<T> {
  winner: 'local' | 'remote' | 'merged';
  value: T | null;
  deleted: boolean;
  updatedAt: string;
  /** 若本地版本胜出或发生双方字段融合，需要再回推云端 */
  needsPushBack: boolean;
}

export interface DerivedSyncCredentials {
  vaultId: string;
  authToken: string;
  authTokenHash: string;
  encKey: CryptoKey;
}
