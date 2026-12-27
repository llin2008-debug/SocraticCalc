/**
 * 端侧同步元数据持久化与公共工具（v3-personal）
 * - 全部同步元数据落入 Dexie pluginData['builtin-sync'] + localStorage 同步镜像（零改动 SCHEMA_VERSION = 1）
 * - Sync Secret 严格独立存于本机 localStorage（绝不进 pluginData、绝不进全量备份、绝不发给 AI）
 */

import type {
  SyncAssetsMode,
  SyncConfig,
  SyncDirtyEntry,
  SyncDomain
} from '../../types/sync';
import { db, type SessionRecord } from '../db/database';
import { ensureDexieReady } from '../db/migration';
import { compactDirtyQueue } from './mergeEngine';

export const SYNC_PLUGIN_ID = 'builtin-sync';
export const SYNC_CONFIG_KEY = 'config_v1';
export const SYNC_DIRTY_QUEUE_KEY = 'dirty_queue_v1';
export const SYNC_KNOWN_MAP_KEY = 'known_records_v1';
export const SYNC_TOMBSTONES_KEY = 'tombstones_v1';
export const SYNC_UPLOADED_ASSETS_KEY = 'uploaded_assets_v1';

export const COACH_PLUGIN_ID = 'builtin-coach';
export const COACH_JOURNAL_KEY_PREFIX = 'journal:';
export const COACH_MISTAKE_META_KEY = 'mistake_meta_v1';
export const COACH_WEEK_THREAD_META_KEY = 'week_thread_meta_v1';
export const COACH_WEEK_THREAD_PREFIX = 'week_thread:';
export const COACH_ARCHIVED_THREADS_KEY = 'archived_week_threads_v1';
export const COACH_STATE_KEYS = new Set([
  'state_v1',
  'schedule_v1',
  'week_plan_v1',
  'weakness_v1',
  'exam_locks_v1'
]);

export const COACH_LS_MIRROR_BY_STATE_KEY: Record<string, string> = {
  state_v1: 'socraticcalc_coach_state_v1',
  schedule_v1: 'socraticcalc_coach_schedule_v1',
  week_plan_v1: 'socraticcalc_coach_week_plan_v1',
  weakness_v1: 'socraticcalc_coach_weakness_v1',
  exam_locks_v1: 'socraticcalc_coach_exam_locks_v1'
};
export const COACH_LS_JOURNALS_KEY = 'socraticcalc_coach_journals_v1';
export const COACH_LS_MISTAKE_META_KEY = 'socraticcalc_coach_mistake_meta_v1';
export const COACH_LS_WEEK_THREAD_META_KEY = 'socraticcalc_coach_week_thread_meta_v1';
export const COACH_LS_WEEK_THREAD_MSGS_KEY = 'socraticcalc_coach_week_thread_msgs_v1';
export const COACH_LS_ARCHIVED_THREADS_KEY =
  'socraticcalc_coach_archived_week_threads_v1';

/** 仅驻留本机的同步口令键（绝不写入 Dexie pluginData，绝不进入全量备份） */
export const LOCAL_SYNC_SECRET_STORAGE_KEY = 'socraticcalc_sync_secret_local_v1';
export const SYNC_CONFIG_FALLBACK_STORAGE_KEY = 'socraticcalc_sync_config_v1';
export const SYNC_DIRTY_FALLBACK_STORAGE_KEY = 'socraticcalc_sync_dirty_v1';
export const SYNC_KNOWN_FALLBACK_STORAGE_KEY = 'socraticcalc_sync_known_v1';
export const SYNC_TOMBSTONES_FALLBACK_STORAGE_KEY = 'socraticcalc_sync_tombstones_v1';
export const SYNC_UPLOADED_ASSETS_FALLBACK_STORAGE_KEY =
  'socraticcalc_sync_uploaded_assets_v1';

export interface LocalSyncRecordSnapshot {
  domain: SyncDomain;
  recordId: string;
  updatedAt: string;
  /** 轻量内容签名，用于检测未改动 updatedAt 或无独立钩子的本地变更 */
  fingerprint: string;
  value: unknown;
}

export interface KnownRecordEntry {
  updatedAt: string;
  fingerprint: string;
}

export type KnownRecordsMap = Record<string, KnownRecordEntry>;
export type TombstonesMap = Record<string, string>;

export function readLsJson<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function writeLsJson(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 忽略隐私模式或配额异常
  }
}

export function generateSyncDeviceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `dev_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function createDefaultSyncConfig(): SyncConfig {
  return {
    enabled: false,
    vaultId: '',
    deviceId: generateSyncDeviceId(),
    lastPulledSeq: 0,
    syncAssetsMode: 'on_demand',
    updatedAt: new Date().toISOString()
  };
}

function sanitizeSyncAssetsMode(raw: unknown): SyncAssetsMode {
  if (raw === 'on_demand' || raw === 'wifi_only' || raw === 'off') return raw;
  return 'on_demand';
}

export function sanitizeSyncConfig(raw: unknown): SyncConfig {
  const def = createDefaultSyncConfig();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return def;
  const obj = raw as Record<string, unknown>;
  return {
    enabled: obj.enabled === true,
    endpointBase:
      typeof obj.endpointBase === 'string' && obj.endpointBase.trim()
        ? obj.endpointBase.trim().replace(/\/+$/, '')
        : undefined,
    vaultId: typeof obj.vaultId === 'string' ? obj.vaultId.trim() : '',
    deviceId:
      typeof obj.deviceId === 'string' && obj.deviceId.trim()
        ? obj.deviceId.trim()
        : def.deviceId,
    lastPulledSeq:
      typeof obj.lastPulledSeq === 'number' &&
      Number.isFinite(obj.lastPulledSeq) &&
      obj.lastPulledSeq >= 0
        ? Math.floor(obj.lastPulledSeq)
        : 0,
    lastSyncedAt:
      typeof obj.lastSyncedAt === 'string' && obj.lastSyncedAt.trim()
        ? obj.lastSyncedAt.trim()
        : undefined,
    syncAssetsMode: sanitizeSyncAssetsMode(obj.syncAssetsMode),
    updatedAt:
      typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
        ? obj.updatedAt.trim()
        : def.updatedAt
  };
}

export function loadLocalSyncSecret(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(LOCAL_SYNC_SECRET_STORAGE_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

export function saveLocalSyncSecret(secret: string): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = secret.trim();
    if (clean) {
      window.localStorage.setItem(LOCAL_SYNC_SECRET_STORAGE_KEY, clean);
    } else {
      window.localStorage.removeItem(LOCAL_SYNC_SECRET_STORAGE_KEY);
    }
  } catch {
    // 忽略局部存储异常
  }
}

async function readPluginDataWithMirror<T>(
  key: string,
  lsKey: string,
  fallback: T
): Promise<T> {
  const localVal = readLsJson<T>(lsKey);
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    return localVal ?? fallback;
  }
  try {
    const rec = await db.pluginData.get([SYNC_PLUGIN_ID, key]);
    if (rec && rec.value !== undefined) {
      return rec.value as T;
    }
    return localVal ?? fallback;
  } catch {
    return localVal ?? fallback;
  }
}

async function writePluginDataWithMirror<T>(
  key: string,
  lsKey: string,
  value: T
): Promise<void> {
  writeLsJson(lsKey, value);
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) return;
  try {
    await db.pluginData.put({
      pluginId: SYNC_PLUGIN_ID,
      key,
      value,
      updatedAt: new Date().toISOString()
    });
  } catch {
    // 依赖 localStorage 镜像保底
  }
}

export async function loadSyncConfig(): Promise<SyncConfig> {
  const raw = await readPluginDataWithMirror<unknown>(
    SYNC_CONFIG_KEY,
    SYNC_CONFIG_FALLBACK_STORAGE_KEY,
    null
  );
  return sanitizeSyncConfig(raw);
}

export async function saveSyncConfig(config: SyncConfig): Promise<SyncConfig> {
  const clean: SyncConfig = {
    ...sanitizeSyncConfig(config),
    updatedAt: new Date().toISOString()
  };
  await writePluginDataWithMirror(
    SYNC_CONFIG_KEY,
    SYNC_CONFIG_FALLBACK_STORAGE_KEY,
    clean
  );
  return clean;
}

export async function loadSyncDirtyQueue(): Promise<SyncDirtyEntry[]> {
  const raw = await readPluginDataWithMirror<unknown>(
    SYNC_DIRTY_QUEUE_KEY,
    SYNC_DIRTY_FALLBACK_STORAGE_KEY,
    []
  );
  if (!Array.isArray(raw)) return [];
  return compactDirtyQueue(raw as SyncDirtyEntry[]);
}

export async function saveSyncDirtyQueue(
  entries: ReadonlyArray<SyncDirtyEntry>
): Promise<void> {
  const compacted = compactDirtyQueue(entries);
  await writePluginDataWithMirror(
    SYNC_DIRTY_QUEUE_KEY,
    SYNC_DIRTY_FALLBACK_STORAGE_KEY,
    compacted
  );
}

export async function enqueueSyncDirty(
  entries: ReadonlyArray<SyncDirtyEntry>
): Promise<void> {
  if (entries.length === 0) return;
  const current = await loadSyncDirtyQueue();
  await saveSyncDirtyQueue([...current, ...entries]);
}

export async function loadKnownRecordsMap(): Promise<KnownRecordsMap> {
  const raw = await readPluginDataWithMirror<unknown>(
    SYNC_KNOWN_MAP_KEY,
    SYNC_KNOWN_FALLBACK_STORAGE_KEY,
    {}
  );
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return raw as KnownRecordsMap;
}

export async function saveKnownRecordsMap(map: KnownRecordsMap): Promise<void> {
  await writePluginDataWithMirror(
    SYNC_KNOWN_MAP_KEY,
    SYNC_KNOWN_FALLBACK_STORAGE_KEY,
    map
  );
}

export async function loadSyncTombstones(): Promise<TombstonesMap> {
  const raw = await readPluginDataWithMirror<unknown>(
    SYNC_TOMBSTONES_KEY,
    SYNC_TOMBSTONES_FALLBACK_STORAGE_KEY,
    {}
  );
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return raw as TombstonesMap;
}

export async function saveSyncTombstones(map: TombstonesMap): Promise<void> {
  await writePluginDataWithMirror(
    SYNC_TOMBSTONES_KEY,
    SYNC_TOMBSTONES_FALLBACK_STORAGE_KEY,
    map
  );
}

/** 持久化已上传成功的图片 assetId 清单，防止刷新页面重复加密上传全量图片 */
export async function loadUploadedAssetIds(): Promise<Set<string>> {
  const raw = await readPluginDataWithMirror<unknown>(
    SYNC_UPLOADED_ASSETS_KEY,
    SYNC_UPLOADED_ASSETS_FALLBACK_STORAGE_KEY,
    []
  );
  if (!Array.isArray(raw)) return new Set();
  return new Set(
    raw.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
  );
}

export async function saveUploadedAssetIds(
  ids: ReadonlySet<string>
): Promise<void> {
  await writePluginDataWithMirror(
    SYNC_UPLOADED_ASSETS_KEY,
    SYNC_UPLOADED_ASSETS_FALLBACK_STORAGE_KEY,
    Array.from(ids)
  );
}

/** 轻量确定性 FNV-1a 内容指纹（同步零依赖，用来判断本地记录是否发生实质改动） */
export function computeRecordFingerprint(value: unknown): string {
  const str = JSON.stringify(value) ?? '';
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${str.length}:${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}`;
}

export function syncCompositeKey(domain: SyncDomain, recordId: string): string {
  return `${domain}:${recordId}`;
}

/**
 * 纯函数：清洗单个 ChatSession 供同步使用
 * - 若消息已绑定 assetId，则剥离内联大 Base64 imageDataUrl（图片改走 sync_blobs 懒同步，保持会话记录极轻）
 */
export function sanitizeSessionForSync(session: SessionRecord): SessionRecord {
  return {
    ...session,
    messages: session.messages.map((msg) => {
      if (msg.assetId && msg.imageDataUrl) {
        const { imageDataUrl: _drop, ...rest } = msg;
        return rest;
      }
      return msg;
    })
  };
}
