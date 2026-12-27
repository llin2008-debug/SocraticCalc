/**
 * 端侧同步状态仓储与细粒度分片映射层（v3-personal）
 * - 全部同步状态存入 Dexie pluginData['builtin-sync'] + localStorage 同步镜像（零改动 SCHEMA_VERSION = 1）
 * - Sync Secret 严格独立存于本机 localStorage（绝不进 pluginData、绝不进 backup.ts、绝不发给 AI）
 * - 按单条业务记录拆成独立 (domain, recordId)，严禁整块上传整个 pluginData 或含任何 API Key
 */

import {
  CHAT_SESSIONS_STORAGE_KEY,
  normalizeSession,
  type ChatSession
} from '../../components/chat/chatStorage';
import {
  loadAppSettings,
  saveAppSettings
} from '../../components/settings/settingsStorage';
import {
  normalizeMistakeItem,
  replaceAllMistakesFromBackup,
  syncMistakesFromLocalStorageToDexie
} from '../../services/mistakeStorage';
import type {
  CoachJournalRecord,
  MistakeCoachMeta
} from '../../types/coach';
import type { FlashcardItem } from '../../types/flashcard';
import type { MistakeItem } from '../../types/mistake';
import type {
  DailyTodoItem,
  PersonalAgentProfile,
  StudyDeadlineItem
} from '../../types/personalAgent';
import type { AppearanceConfig } from '../../types/personalization';
import type { SubjectDefinition } from '../../types/subject';
import type {
  SyncAssetsMode,
  SyncConfig,
  SyncDirtyEntry,
  SyncDomain
} from '../../types/sync';
import {
  loadPersonalAgentProfile,
  sanitizePersonalAgentProfile,
  savePersonalAgentProfile
} from '../agent/personalAgentProfile';
import {
  sanitizeSettingsForBackup,
  type SanitizedBackupSettings
} from '../db/backup';
import {
  db,
  type DeclarativePluginRecord,
  type MemoryRecord,
  type RagDocRecord,
  type SessionRecord
} from '../db/database';
import { ensureDexieReady } from '../db/migration';
import {
  listSavedStudyGuides,
  STUDY_GUIDE_FALLBACK_STORAGE_KEY,
  STUDY_GUIDE_HISTORY_KEY,
  STUDY_GUIDE_PLUGIN_ID,
  type SavedStudyGuideRecord
} from '../db/studyGuideRepo';
import {
  loadStudyPlan,
  saveStudyPlan
} from '../db/studyPlanRepo';
import {
  FLASHCARD_KEY_PREFIX,
  FLASHCARD_PLUGIN_ID,
  listFlashcards
} from '../plugins/flashcardService';
import { normalizeExamDocument } from '../rag/examStorage';
import {
  loadSubjects,
  normalizeSubjects,
  saveSubjects
} from '../subjects/subjectStorage';
import {
  loadAppearanceConfig,
  saveAppearanceConfig
} from '../theme/appearanceStorage';
import {
  compactDirtyQueue,
  mergeCoachJournalRecord,
  mergeFlashcardRecord,
  mergeLwwRecord,
  mergeMistakeCoachMetaRecord,
  mergeSessionRecord
} from './mergeEngine';

export const SYNC_PLUGIN_ID = 'builtin-sync';
export const SYNC_CONFIG_KEY = 'config_v1';
export const SYNC_DIRTY_QUEUE_KEY = 'dirty_queue_v1';
export const SYNC_KNOWN_MAP_KEY = 'known_records_v1';
export const SYNC_TOMBSTONES_KEY = 'tombstones_v1';

export const COACH_PLUGIN_ID = 'builtin-coach';
export const COACH_JOURNAL_KEY_PREFIX = 'journal:';
export const COACH_MISTAKE_META_KEY = 'mistake_meta_v1';
export const COACH_STATE_KEYS = new Set([
  'state_v1',
  'schedule_v1',
  'week_plan_v1',
  'weakness_v1',
  'exam_locks_v1'
]);

/** 仅驻留本机的同步口令键（绝不写入 Dexie pluginData，绝不进入全量备份） */
export const LOCAL_SYNC_SECRET_STORAGE_KEY = 'socraticcalc_sync_secret_local_v1';
export const SYNC_CONFIG_FALLBACK_STORAGE_KEY = 'socraticcalc_sync_config_v1';
export const SYNC_DIRTY_FALLBACK_STORAGE_KEY = 'socraticcalc_sync_dirty_v1';
export const SYNC_KNOWN_FALLBACK_STORAGE_KEY = 'socraticcalc_sync_known_v1';
export const SYNC_TOMBSTONES_FALLBACK_STORAGE_KEY = 'socraticcalc_sync_tombstones_v1';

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

function readLsJson<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeLsJson(key: string, value: unknown): void {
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

export interface RawLocalDataBundle {
  sessions: SessionRecord[];
  mistakes: MistakeItem[];
  flashcards: FlashcardItem[];
  memories: MemoryRecord[];
  ragDocs: RagDocRecord[];
  declarativePlugins: DeclarativePluginRecord[];
  studyGuides: SavedStudyGuideRecord[];
  deadlines: StudyDeadlineItem[];
  todos: DailyTodoItem[];
  coachStateRows: Array<{ key: string; value: unknown; updatedAt: string }>;
  coachJournals: CoachJournalRecord[];
  mistakeCoachMetas: MistakeCoachMeta[];
  personalAgentProfile: PersonalAgentProfile;
  appearance: AppearanceConfig;
  subjects: SubjectDefinition[];
  sanitizedSettings: SanitizedBackupSettings;
}

/**
 * 纯函数分片映射器：将本地全部业务数据严格拆分为细粒度 (domain, recordId) 记录数组
 * - 严禁整块上传整个 pluginData
 * - 强制排除内置样卷、内置默认插件以及任何 API Key
 */
export function decomposeLocalBundleToSyncRecords(
  bundle: RawLocalDataBundle
): LocalSyncRecordSnapshot[] {
  const out: LocalSyncRecordSnapshot[] = [];
  const push = (domain: SyncDomain, recordId: string, updatedAt: string, value: unknown) => {
    out.push({
      domain,
      recordId,
      updatedAt,
      fingerprint: computeRecordFingerprint(value),
      value
    });
  };

  for (const s of bundle.sessions) {
    const clean = sanitizeSessionForSync(s);
    push('session', clean.id, clean.updatedAt || clean.createdAt, clean);
  }

  for (const m of bundle.mistakes) {
    push('mistake', m.id, m.createdAt, m);
  }

  for (const c of bundle.flashcards) {
    push('flashcard', c.id, c.updatedAt || c.createdAt, c);
  }

  for (const mem of bundle.memories) {
    push('memory', mem.id, mem.updatedAt || mem.createdAt, mem);
  }

  for (const doc of bundle.ragDocs) {
    if (doc.isPreset) continue;
    push('rag_doc', doc.id, doc.updatedAt || doc.uploadedAt, doc);
  }

  for (const plugin of bundle.declarativePlugins) {
    if (plugin.id.startsWith('builtin-')) continue;
    push('plugin', plugin.id, plugin.updatedAt, plugin);
  }

  for (const guide of bundle.studyGuides) {
    push('study_guide', guide.id, guide.generatedAt, guide);
  }

  for (const ddl of bundle.deadlines) {
    push('study_plan', `deadline:${ddl.id}`, ddl.updatedAt || ddl.createdAt, {
      kind: 'deadline',
      item: ddl
    });
  }

  for (const todo of bundle.todos) {
    push('study_plan', `todo:${todo.id}`, todo.updatedAt || todo.createdAt, {
      kind: 'todo',
      item: todo
    });
  }

  for (const row of bundle.coachStateRows) {
    if (!COACH_STATE_KEYS.has(row.key)) continue;
    push('coach_state', row.key, row.updatedAt, row.value);
  }

  for (const journal of bundle.coachJournals) {
    push('coach_journal', journal.date, journal.updatedAt, journal);
  }

  for (const meta of bundle.mistakeCoachMetas) {
    push('mistake_meta', meta.mistakeId, meta.updatedAt, meta);
  }

  // 配置与偏好域（严格脱敏，绝不含任何 API Key）
  push(
    'profile',
    'agent_profile',
    '1970-01-01T00:00:00.000Z',
    bundle.personalAgentProfile
  );
  push('profile', 'appearance', '1970-01-01T00:00:00.000Z', bundle.appearance);
  push('profile', 'subjects', '1970-01-01T00:00:00.000Z', bundle.subjects);
  push(
    'profile',
    'sanitized_settings',
    '1970-01-01T00:00:00.000Z',
    bundle.sanitizedSettings
  );

  return out;
}

/**
 * 纯函数变更检测器：对比当前本地记录集合与上次已同步快照，自动产出生效增量与删除墓碑
 */
export function diffSnapshotsToDirtyEntries(params: {
  current: ReadonlyArray<LocalSyncRecordSnapshot>;
  known: KnownRecordsMap;
  existingDirty: ReadonlyArray<SyncDirtyEntry>;
  nowIso?: string;
}): SyncDirtyEntry[] {
  const { current, known, existingDirty, nowIso = new Date().toISOString() } = params;
  const generated: SyncDirtyEntry[] = [...existingDirty];
  const currentKeys = new Set<string>();

  for (const item of current) {
    const key = syncCompositeKey(item.domain, item.recordId);
    currentKeys.add(key);
    const prev = known[key];
    if (!prev || prev.fingerprint !== item.fingerprint) {
      const effectiveUpdatedAt =
        item.updatedAt && item.updatedAt !== '1970-01-01T00:00:00.000Z'
          ? item.updatedAt
          : nowIso;
      generated.push({
        domain: item.domain,
        recordId: item.recordId,
        deleted: false,
        updatedAt: effectiveUpdatedAt
      });
    }
  }

  // 上次存在但当前已从本地移除的记录 → 自动生成 deleted: true 墓碑
  for (const key of Object.keys(known)) {
    if (currentKeys.has(key)) continue;
    const sep = key.indexOf(':');
    if (sep <= 0) continue;
    const domain = key.slice(0, sep) as SyncDomain;
    const recordId = key.slice(sep + 1);
    if (domain === 'profile') continue;
    generated.push({
      domain,
      recordId,
      deleted: true,
      updatedAt: nowIso
    });
  }

  return compactDirtyQueue(generated);
}

/**
 * 从当前 Dexie + localStorage 读取全部业务数据并拆片为细粒度同步记录
 */
export async function collectLocalSyncRecords(): Promise<LocalSyncRecordSnapshot[]> {
  const ready = await ensureDexieReady();
  const syncedMistakes = await syncMistakesFromLocalStorageToDexie();
  const studyPlan = await loadStudyPlan();
  const flashcards = await listFlashcards();
  const studyGuides = await listSavedStudyGuides();
  const sanitizedSettings = sanitizeSettingsForBackup(loadAppSettings());
  const personalAgentProfile = loadPersonalAgentProfile();
  const appearance = loadAppearanceConfig();
  const subjects = loadSubjects();

  let sessions: SessionRecord[] = [];
  let memories: MemoryRecord[] = [];
  let ragDocs: RagDocRecord[] = [];
  let declarativePlugins: DeclarativePluginRecord[] = [];
  const coachStateRows: Array<{ key: string; value: unknown; updatedAt: string }> = [];
  const coachJournals: CoachJournalRecord[] = [];
  let mistakeCoachMetas: MistakeCoachMeta[] = [];

  if (ready.ok && !ready.fallbackToLocalStorage) {
    const [
      dbSessions,
      dbMemories,
      dbRagDocs,
      dbPlugins,
      coachPluginRows
    ] = await Promise.all([
      db.sessions.toArray(),
      db.memories.toArray(),
      db.ragDocs.toArray(),
      db.declarativePlugins.toArray(),
      db.pluginData.where('pluginId').equals(COACH_PLUGIN_ID).toArray()
    ]);

    sessions = dbSessions;
    memories = dbMemories;
    ragDocs = dbRagDocs;
    declarativePlugins = dbPlugins;

    for (const row of coachPluginRows) {
      if (COACH_STATE_KEYS.has(row.key)) {
        coachStateRows.push({
          key: row.key,
          value: row.value,
          updatedAt: row.updatedAt
        });
      } else if (
        row.key.startsWith(COACH_JOURNAL_KEY_PREFIX) &&
        row.value &&
        typeof row.value === 'object'
      ) {
        coachJournals.push(row.value as CoachJournalRecord);
      } else if (
        row.key === COACH_MISTAKE_META_KEY &&
        row.value &&
        typeof row.value === 'object' &&
        !Array.isArray(row.value)
      ) {
        mistakeCoachMetas = Object.values(
          row.value as Record<string, MistakeCoachMeta>
        );
      }
    }
  } else {
    const lsSessions = readLsJson<unknown[]>(CHAT_SESSIONS_STORAGE_KEY) ?? [];
    sessions = lsSessions
      .map(normalizeSession)
      .filter((s): s is ChatSession => s !== null);
  }

  return decomposeLocalBundleToSyncRecords({
    sessions,
    mistakes: syncedMistakes,
    flashcards,
    memories,
    ragDocs,
    declarativePlugins,
    studyGuides,
    deadlines: studyPlan.deadlines,
    todos: studyPlan.todos,
    coachStateRows,
    coachJournals,
    mistakeCoachMetas,
    personalAgentProfile,
    appearance,
    subjects,
    sanitizedSettings
  });
}

export interface ApplyRemoteSyncRecordParams {
  domain: SyncDomain;
  recordId: string;
  updatedAt: string;
  deleted: boolean;
  value: unknown;
  tombstones: TombstonesMap;
}

export interface ApplyRemoteSyncRecordResult {
  changedLocal: boolean;
  needsPushBack: boolean;
  resultingFingerprint?: string;
  resultingUpdatedAt: string;
  resultingDeleted: boolean;
}

/**
 * 将单条解密后的远端记录通过分域 mergeEngine 无冲突合并并写回本地 Dexie + localStorage 镜像
 */
export async function applyRemoteSyncRecord(
  params: ApplyRemoteSyncRecordParams
): Promise<ApplyRemoteSyncRecordResult> {
  const { domain, recordId, updatedAt, deleted, value, tombstones } = params;
  const ready = await ensureDexieReady();
  const useDexie = ready.ok && !ready.fallbackToLocalStorage;
  const compKey = syncCompositeKey(domain, recordId);
  const localDeletedAt = tombstones[compKey];

  const makeLocalDeletedWrap = <T,>() =>
    localDeletedAt
      ? { value: null as T | null, updatedAt: localDeletedAt, deleted: true }
      : null;

  if (domain === 'session') {
    const existing = useDexie ? (await db.sessions.get(recordId)) ?? null : null;
    const localWrap = existing
      ? { value: existing, updatedAt: existing.updatedAt, deleted: false }
      : makeLocalDeletedWrap<SessionRecord>();
    const remoteSession = !deleted ? normalizeSession(value) : null;
    const outcome = mergeSessionRecord(localWrap, {
      value: remoteSession,
      updatedAt,
      deleted: deleted || !remoteSession
    });

    if (outcome.winner === 'local') {
      return {
        changedLocal: false,
        needsPushBack: outcome.needsPushBack,
        resultingFingerprint: existing ? computeRecordFingerprint(sanitizeSessionForSync(existing)) : undefined,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: outcome.deleted
      };
    }

    if (outcome.deleted || !outcome.value) {
      if (useDexie) await db.sessions.delete(recordId);
      tombstones[compKey] = outcome.updatedAt;
      return {
        changedLocal: Boolean(existing),
        needsPushBack: outcome.needsPushBack,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: true
      };
    }

    delete tombstones[compKey];
    const clean = outcome.value as SessionRecord;
    if (useDexie) await db.sessions.put(clean);
    return {
      changedLocal: true,
      needsPushBack: outcome.needsPushBack,
      resultingFingerprint: computeRecordFingerprint(sanitizeSessionForSync(clean)),
      resultingUpdatedAt: clean.updatedAt,
      resultingDeleted: false
    };
  }

  if (domain === 'mistake') {
    const allMistakes = await syncMistakesFromLocalStorageToDexie();
    const existing = allMistakes.find((m) => m.id === recordId) ?? null;
    const localWrap = existing
      ? { value: existing, updatedAt: existing.createdAt, deleted: false }
      : makeLocalDeletedWrap<MistakeItem>();
    const remoteItem = !deleted ? normalizeMistakeItem(value) : null;
    const outcome = mergeLwwRecord(localWrap, {
      value: remoteItem,
      updatedAt,
      deleted: deleted || !remoteItem
    });

    if (outcome.winner === 'local') {
      return {
        changedLocal: false,
        needsPushBack: outcome.needsPushBack,
        resultingFingerprint: existing ? computeRecordFingerprint(existing) : undefined,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: outcome.deleted
      };
    }

    if (outcome.deleted || !outcome.value) {
      const filtered = allMistakes.filter((m) => m.id !== recordId);
      await replaceAllMistakesFromBackup(filtered);
      tombstones[compKey] = outcome.updatedAt;
      return {
        changedLocal: Boolean(existing),
        needsPushBack: outcome.needsPushBack,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: true
      };
    }

    delete tombstones[compKey];
    const nextList = existing
      ? allMistakes.map((m) => (m.id === recordId ? outcome.value! : m))
      : [outcome.value, ...allMistakes];
    await replaceAllMistakesFromBackup(nextList);
    return {
      changedLocal: true,
      needsPushBack: outcome.needsPushBack,
      resultingFingerprint: computeRecordFingerprint(outcome.value),
      resultingUpdatedAt: outcome.updatedAt,
      resultingDeleted: false
    };
  }

  if (domain === 'flashcard') {
    const key = `${FLASHCARD_KEY_PREFIX}${recordId}`;
    const existingRow = useDexie
      ? await db.pluginData.get([FLASHCARD_PLUGIN_ID, key])
      : undefined;
    const existing = (existingRow?.value as FlashcardItem | undefined) ?? null;
    const localWrap = existing
      ? { value: existing, updatedAt: existing.updatedAt, deleted: false }
      : makeLocalDeletedWrap<FlashcardItem>();
    const remoteCard =
      !deleted && value && typeof value === 'object' ? (value as FlashcardItem) : null;

    const outcome = mergeFlashcardRecord(localWrap, {
      value: remoteCard,
      updatedAt,
      deleted: deleted || !remoteCard
    });

    if (outcome.winner === 'local') {
      return {
        changedLocal: false,
        needsPushBack: outcome.needsPushBack,
        resultingFingerprint: existing ? computeRecordFingerprint(existing) : undefined,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: outcome.deleted
      };
    }

    if (outcome.deleted || !outcome.value) {
      if (useDexie) await db.pluginData.delete([FLASHCARD_PLUGIN_ID, key]);
      tombstones[compKey] = outcome.updatedAt;
      return {
        changedLocal: Boolean(existing),
        needsPushBack: outcome.needsPushBack,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: true
      };
    }

    delete tombstones[compKey];
    if (useDexie) {
      await db.pluginData.put({
        pluginId: FLASHCARD_PLUGIN_ID,
        key,
        value: outcome.value,
        updatedAt: outcome.value.updatedAt
      });
    }
    return {
      changedLocal: true,
      needsPushBack: outcome.needsPushBack,
      resultingFingerprint: computeRecordFingerprint(outcome.value),
      resultingUpdatedAt: outcome.value.updatedAt,
      resultingDeleted: false
    };
  }

  if (domain === 'study_plan') {
    const plan = await loadStudyPlan();
    const isDeadline = recordId.startsWith('deadline:');
    const isTodo = recordId.startsWith('todo:');
    const innerId = isDeadline
      ? recordId.slice('deadline:'.length)
      : isTodo
        ? recordId.slice('todo:'.length)
        : recordId;

    if (isDeadline) {
      const existing = plan.deadlines.find((d) => d.id === innerId) ?? null;
      const localWrap = existing
        ? { value: existing, updatedAt: existing.updatedAt, deleted: false }
        : makeLocalDeletedWrap<StudyDeadlineItem>();
      const remoteObj =
        !deleted && value && typeof value === 'object'
          ? ((value as { item?: StudyDeadlineItem }).item ?? null)
          : null;
      const outcome = mergeLwwRecord(localWrap, {
        value: remoteObj,
        updatedAt,
        deleted: deleted || !remoteObj
      });

      if (outcome.winner === 'local') {
        return {
          changedLocal: false,
          needsPushBack: outcome.needsPushBack,
          resultingFingerprint: existing
            ? computeRecordFingerprint({ kind: 'deadline', item: existing })
            : undefined,
          resultingUpdatedAt: outcome.updatedAt,
          resultingDeleted: outcome.deleted
        };
      }

      if (outcome.deleted || !outcome.value) {
        await saveStudyPlan({
          ...plan,
          deadlines: plan.deadlines.filter((d) => d.id !== innerId)
        });
        tombstones[compKey] = outcome.updatedAt;
        return {
          changedLocal: Boolean(existing),
          needsPushBack: outcome.needsPushBack,
          resultingUpdatedAt: outcome.updatedAt,
          resultingDeleted: true
        };
      }

      delete tombstones[compKey];
      const nextDeadlines = existing
        ? plan.deadlines.map((d) => (d.id === innerId ? outcome.value! : d))
        : [...plan.deadlines, outcome.value];
      await saveStudyPlan({ ...plan, deadlines: nextDeadlines });
      return {
        changedLocal: true,
        needsPushBack: outcome.needsPushBack,
        resultingFingerprint: computeRecordFingerprint({
          kind: 'deadline',
          item: outcome.value
        }),
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: false
      };
    }

    if (isTodo) {
      const existing = plan.todos.find((t) => t.id === innerId) ?? null;
      const localWrap = existing
        ? { value: existing, updatedAt: existing.updatedAt, deleted: false }
        : makeLocalDeletedWrap<DailyTodoItem>();
      const remoteObj =
        !deleted && value && typeof value === 'object'
          ? ((value as { item?: DailyTodoItem }).item ?? null)
          : null;
      const outcome = mergeLwwRecord(localWrap, {
        value: remoteObj,
        updatedAt,
        deleted: deleted || !remoteObj
      });

      if (outcome.winner === 'local') {
        return {
          changedLocal: false,
          needsPushBack: outcome.needsPushBack,
          resultingFingerprint: existing
            ? computeRecordFingerprint({ kind: 'todo', item: existing })
            : undefined,
          resultingUpdatedAt: outcome.updatedAt,
          resultingDeleted: outcome.deleted
        };
      }

      if (outcome.deleted || !outcome.value) {
        await saveStudyPlan({
          ...plan,
          todos: plan.todos.filter((t) => t.id !== innerId)
        });
        tombstones[compKey] = outcome.updatedAt;
        return {
          changedLocal: Boolean(existing),
          needsPushBack: outcome.needsPushBack,
          resultingUpdatedAt: outcome.updatedAt,
          resultingDeleted: true
        };
      }

      delete tombstones[compKey];
      const nextTodos = existing
        ? plan.todos.map((t) => (t.id === innerId ? outcome.value! : t))
        : [...plan.todos, outcome.value];
      await saveStudyPlan({ ...plan, todos: nextTodos });
      return {
        changedLocal: true,
        needsPushBack: outcome.needsPushBack,
        resultingFingerprint: computeRecordFingerprint({
          kind: 'todo',
          item: outcome.value
        }),
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: false
      };
    }
  }

  if (domain === 'coach_journal') {
    const dbKey = `${COACH_JOURNAL_KEY_PREFIX}${recordId}`;
    const existingRow = useDexie
      ? await db.pluginData.get([COACH_PLUGIN_ID, dbKey])
      : undefined;
    const existing = (existingRow?.value as CoachJournalRecord | undefined) ?? null;
    const localWrap = existing
      ? { value: existing, updatedAt: existing.updatedAt, deleted: false }
      : makeLocalDeletedWrap<CoachJournalRecord>();
    const remoteJournal =
      !deleted && value && typeof value === 'object'
        ? (value as CoachJournalRecord)
        : null;

    const outcome = mergeCoachJournalRecord(localWrap, {
      value: remoteJournal,
      updatedAt,
      deleted: deleted || !remoteJournal
    });

    if (outcome.winner === 'local') {
      return {
        changedLocal: false,
        needsPushBack: outcome.needsPushBack,
        resultingFingerprint: existing ? computeRecordFingerprint(existing) : undefined,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: outcome.deleted
      };
    }

    if (outcome.deleted || !outcome.value) {
      if (useDexie) await db.pluginData.delete([COACH_PLUGIN_ID, dbKey]);
      tombstones[compKey] = outcome.updatedAt;
      return {
        changedLocal: Boolean(existing),
        needsPushBack: outcome.needsPushBack,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: true
      };
    }

    delete tombstones[compKey];
    if (useDexie) {
      await db.pluginData.put({
        pluginId: COACH_PLUGIN_ID,
        key: dbKey,
        value: outcome.value,
        updatedAt: outcome.value.updatedAt
      });
    }
    return {
      changedLocal: true,
      needsPushBack: outcome.needsPushBack,
      resultingFingerprint: computeRecordFingerprint(outcome.value),
      resultingUpdatedAt: outcome.value.updatedAt,
      resultingDeleted: false
    };
  }

  if (domain === 'mistake_meta') {
    const existingRow = useDexie
      ? await db.pluginData.get([COACH_PLUGIN_ID, COACH_MISTAKE_META_KEY])
      : undefined;
    const map: Record<string, MistakeCoachMeta> =
      existingRow?.value &&
      typeof existingRow.value === 'object' &&
      !Array.isArray(existingRow.value)
        ? { ...(existingRow.value as Record<string, MistakeCoachMeta>) }
        : {};
    const existing = map[recordId] ?? null;
    const localWrap = existing
      ? { value: existing, updatedAt: existing.updatedAt, deleted: false }
      : makeLocalDeletedWrap<MistakeCoachMeta>();
    const remoteMeta =
      !deleted && value && typeof value === 'object'
        ? (value as MistakeCoachMeta)
        : null;

    const outcome = mergeMistakeCoachMetaRecord(localWrap, {
      value: remoteMeta,
      updatedAt,
      deleted: deleted || !remoteMeta
    });

    if (outcome.winner === 'local') {
      return {
        changedLocal: false,
        needsPushBack: outcome.needsPushBack,
        resultingFingerprint: existing ? computeRecordFingerprint(existing) : undefined,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: outcome.deleted
      };
    }

    if (outcome.deleted || !outcome.value) {
      delete map[recordId];
      tombstones[compKey] = outcome.updatedAt;
    } else {
      delete tombstones[compKey];
      map[recordId] = outcome.value;
    }

    if (useDexie) {
      await db.pluginData.put({
        pluginId: COACH_PLUGIN_ID,
        key: COACH_MISTAKE_META_KEY,
        value: map,
        updatedAt: outcome.updatedAt
      });
    }

    return {
      changedLocal: true,
      needsPushBack: outcome.needsPushBack,
      resultingFingerprint: outcome.value
        ? computeRecordFingerprint(outcome.value)
        : undefined,
      resultingUpdatedAt: outcome.updatedAt,
      resultingDeleted: outcome.deleted
    };
  }

  if (domain === 'coach_state' && COACH_STATE_KEYS.has(recordId)) {
    const existingRow = useDexie
      ? await db.pluginData.get([COACH_PLUGIN_ID, recordId])
      : undefined;
    const localWrap = existingRow
      ? { value: existingRow.value, updatedAt: existingRow.updatedAt, deleted: false }
      : makeLocalDeletedWrap<unknown>();
    const outcome = mergeLwwRecord(localWrap, { value, updatedAt, deleted });

    if (outcome.winner === 'local') {
      return {
        changedLocal: false,
        needsPushBack: outcome.needsPushBack,
        resultingFingerprint: existingRow
          ? computeRecordFingerprint(existingRow.value)
          : undefined,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: outcome.deleted
      };
    }

    if (outcome.deleted) {
      if (useDexie) await db.pluginData.delete([COACH_PLUGIN_ID, recordId]);
      tombstones[compKey] = outcome.updatedAt;
      return {
        changedLocal: Boolean(existingRow),
        needsPushBack: outcome.needsPushBack,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: true
      };
    }

    delete tombstones[compKey];
    if (useDexie) {
      await db.pluginData.put({
        pluginId: COACH_PLUGIN_ID,
        key: recordId,
        value: outcome.value,
        updatedAt: outcome.updatedAt
      });
    }
    return {
      changedLocal: true,
      needsPushBack: outcome.needsPushBack,
      resultingFingerprint: computeRecordFingerprint(outcome.value),
      resultingUpdatedAt: outcome.updatedAt,
      resultingDeleted: false
    };
  }

  if (domain === 'memory' && useDexie) {
    const existing = (await db.memories.get(recordId)) ?? null;
    const localWrap = existing
      ? { value: existing, updatedAt: existing.updatedAt, deleted: false }
      : makeLocalDeletedWrap<MemoryRecord>();
    const remoteMem =
      !deleted && value && typeof value === 'object'
        ? (value as MemoryRecord)
        : null;
    const outcome = mergeLwwRecord(localWrap, {
      value: remoteMem,
      updatedAt,
      deleted: deleted || !remoteMem
    });

    if (outcome.winner === 'local') {
      return {
        changedLocal: false,
        needsPushBack: outcome.needsPushBack,
        resultingFingerprint: existing ? computeRecordFingerprint(existing) : undefined,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: outcome.deleted
      };
    }

    if (outcome.deleted || !outcome.value) {
      await db.memories.delete(recordId);
      tombstones[compKey] = outcome.updatedAt;
      return {
        changedLocal: Boolean(existing),
        needsPushBack: outcome.needsPushBack,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: true
      };
    }

    delete tombstones[compKey];
    await db.memories.put(outcome.value);
    return {
      changedLocal: true,
      needsPushBack: outcome.needsPushBack,
      resultingFingerprint: computeRecordFingerprint(outcome.value),
      resultingUpdatedAt: outcome.updatedAt,
      resultingDeleted: false
    };
  }

  if (domain === 'rag_doc' && useDexie) {
    const existing = (await db.ragDocs.get(recordId)) ?? null;
    const localWrap = existing
      ? { value: existing, updatedAt: existing.updatedAt, deleted: false }
      : makeLocalDeletedWrap<RagDocRecord>();
    const normalizedDoc = !deleted ? normalizeExamDocument(value) : null;
    const remoteDoc: RagDocRecord | null = normalizedDoc
      ? {
          ...normalizedDoc,
          subjectId:
            typeof (value as Record<string, unknown>)?.subjectId === 'string'
              ? ((value as Record<string, unknown>).subjectId as string)
              : undefined,
          updatedAt
        }
      : null;
    const outcome = mergeLwwRecord(localWrap, {
      value: remoteDoc,
      updatedAt,
      deleted: deleted || !remoteDoc
    });

    if (outcome.winner === 'local') {
      return {
        changedLocal: false,
        needsPushBack: outcome.needsPushBack,
        resultingFingerprint: existing ? computeRecordFingerprint(existing) : undefined,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: outcome.deleted
      };
    }

    if (outcome.deleted || !outcome.value) {
      await db.ragDocs.delete(recordId);
      tombstones[compKey] = outcome.updatedAt;
      return {
        changedLocal: Boolean(existing),
        needsPushBack: outcome.needsPushBack,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: true
      };
    }

    delete tombstones[compKey];
    await db.ragDocs.put(outcome.value);
    return {
      changedLocal: true,
      needsPushBack: outcome.needsPushBack,
      resultingFingerprint: computeRecordFingerprint(outcome.value),
      resultingUpdatedAt: outcome.updatedAt,
      resultingDeleted: false
    };
  }

  if (domain === 'plugin' && useDexie) {
    const existing = (await db.declarativePlugins.get(recordId)) ?? null;
    const localWrap = existing
      ? { value: existing, updatedAt: existing.updatedAt, deleted: false }
      : makeLocalDeletedWrap<DeclarativePluginRecord>();
    const remotePlugin =
      !deleted && value && typeof value === 'object'
        ? (value as DeclarativePluginRecord)
        : null;
    const outcome = mergeLwwRecord(localWrap, {
      value: remotePlugin,
      updatedAt,
      deleted: deleted || !remotePlugin
    });

    if (outcome.winner === 'local') {
      return {
        changedLocal: false,
        needsPushBack: outcome.needsPushBack,
        resultingFingerprint: existing ? computeRecordFingerprint(existing) : undefined,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: outcome.deleted
      };
    }

    if (outcome.deleted || !outcome.value) {
      await db.declarativePlugins.delete(recordId);
      tombstones[compKey] = outcome.updatedAt;
      return {
        changedLocal: Boolean(existing),
        needsPushBack: outcome.needsPushBack,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: true
      };
    }

    delete tombstones[compKey];
    await db.declarativePlugins.put(outcome.value);
    return {
      changedLocal: true,
      needsPushBack: outcome.needsPushBack,
      resultingFingerprint: computeRecordFingerprint(outcome.value),
      resultingUpdatedAt: outcome.updatedAt,
      resultingDeleted: false
    };
  }

  if (domain === 'study_guide') {
    const currentGuides = await listSavedStudyGuides();
    const existing = currentGuides.find((g) => g.id === recordId) ?? null;
    const localWrap = existing
      ? { value: existing, updatedAt: existing.generatedAt, deleted: false }
      : makeLocalDeletedWrap<SavedStudyGuideRecord>();
    const remoteGuide =
      !deleted && value && typeof value === 'object'
        ? (value as SavedStudyGuideRecord)
        : null;
    const outcome = mergeLwwRecord(localWrap, {
      value: remoteGuide,
      updatedAt,
      deleted: deleted || !remoteGuide
    });

    if (outcome.winner === 'local') {
      return {
        changedLocal: false,
        needsPushBack: outcome.needsPushBack,
        resultingFingerprint: existing ? computeRecordFingerprint(existing) : undefined,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: outcome.deleted
      };
    }

    let nextGuides: SavedStudyGuideRecord[];
    if (outcome.deleted || !outcome.value) {
      nextGuides = currentGuides.filter((g) => g.id !== recordId);
      tombstones[compKey] = outcome.updatedAt;
    } else {
      delete tombstones[compKey];
      nextGuides = existing
        ? currentGuides.map((g) => (g.id === recordId ? outcome.value! : g))
        : [outcome.value, ...currentGuides].slice(0, 10);
    }

    writeLsJson(STUDY_GUIDE_FALLBACK_STORAGE_KEY, {
      items: nextGuides,
      updatedAt: outcome.updatedAt
    });
    if (useDexie) {
      await db.pluginData.put({
        pluginId: STUDY_GUIDE_PLUGIN_ID,
        key: STUDY_GUIDE_HISTORY_KEY,
        value: nextGuides,
        updatedAt: outcome.updatedAt
      });
    }

    return {
      changedLocal: true,
      needsPushBack: outcome.needsPushBack,
      resultingFingerprint: outcome.value
        ? computeRecordFingerprint(outcome.value)
        : undefined,
      resultingUpdatedAt: outcome.updatedAt,
      resultingDeleted: outcome.deleted
    };
  }

  if (domain === 'profile' && !deleted && value && typeof value === 'object') {
    if (recordId === 'agent_profile') {
      const clean = sanitizePersonalAgentProfile(value);
      savePersonalAgentProfile(clean);
      return {
        changedLocal: true,
        needsPushBack: false,
        resultingFingerprint: computeRecordFingerprint(clean),
        resultingUpdatedAt: updatedAt,
        resultingDeleted: false
      };
    }
    if (recordId === 'appearance') {
      saveAppearanceConfig(value as AppearanceConfig);
      return {
        changedLocal: true,
        needsPushBack: false,
        resultingFingerprint: computeRecordFingerprint(value),
        resultingUpdatedAt: updatedAt,
        resultingDeleted: false
      };
    }
    if (recordId === 'subjects' && Array.isArray(value)) {
      const clean = normalizeSubjects(value);
      saveSubjects(clean);
      return {
        changedLocal: true,
        needsPushBack: false,
        resultingFingerprint: computeRecordFingerprint(clean),
        resultingUpdatedAt: updatedAt,
        resultingDeleted: false
      };
    }
    if (recordId === 'sanitized_settings') {
      const remoteSettings = value as Partial<SanitizedBackupSettings>;
      const currentSettings = loadAppSettings();
      // 绝对保留本机模型 apiKey，仅同步非敏感配置
      saveAppSettings({
        ...currentSettings,
        modelConfig: {
          ...currentSettings.modelConfig,
          baseUrl: remoteSettings.modelConfig?.baseUrl ?? currentSettings.modelConfig.baseUrl,
          model: remoteSettings.modelConfig?.model ?? currentSettings.modelConfig.model,
          demoMode:
            typeof remoteSettings.modelConfig?.demoMode === 'boolean'
              ? remoteSettings.modelConfig.demoMode
              : currentSettings.modelConfig.demoMode
        },
        toneConfig: remoteSettings.toneConfig ?? currentSettings.toneConfig,
        enableRag:
          typeof remoteSettings.enableRag === 'boolean'
            ? remoteSettings.enableRag
            : currentSettings.enableRag
      });
      return {
        changedLocal: true,
        needsPushBack: false,
        resultingFingerprint: computeRecordFingerprint(
          sanitizeSettingsForBackup(loadAppSettings())
        ),
        resultingUpdatedAt: updatedAt,
        resultingDeleted: false
      };
    }
  }

  return {
    changedLocal: false,
    needsPushBack: false,
    resultingUpdatedAt: updatedAt,
    resultingDeleted: deleted
  };
}
