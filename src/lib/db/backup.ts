import {
  CHAT_ACTIVE_SESSION_KEY,
  normalizeSession,
  type ChatSession
} from '../../components/chat/chatStorage';
import {
  loadAppSettings,
  MAX_CUSTOM_TONE_LENGTH,
  clampCustomNote,
  saveAppSettings
} from '../../components/settings/settingsStorage';
import { exportFile, sanitizeExportFilename } from '../../services/fileExport';
import {
  normalizeMistakeItem,
  replaceAllMistakesFromBackup,
  syncMistakesFromLocalStorageToDexie
} from '../../services/mistakeStorage';
import type { MistakeItem } from '../../types/mistake';
import type { PersonalAgentProfile } from '../../types/personalAgent';
import type { AppearanceConfig } from '../../types/personalization';
import type { AppSettings, TutorTonePreset } from '../../types/settings';
import type { SubjectDefinition } from '../../types/subject';
import {
  loadPersonalAgentProfile,
  sanitizePersonalAgentProfile,
  savePersonalAgentProfile
} from '../agent/personalAgentProfile';
import {
  loadSubjects,
  normalizeSubjects,
  saveSubjects
} from '../subjects/subjectStorage';
import {
  loadAppearanceConfig,
  saveAppearanceConfig
} from '../theme/appearanceStorage';
import { normalizeExamDocument } from '../rag/examStorage';
import {
  COACH_ARCHIVED_THREADS_KEY,
  COACH_JOURNAL_KEY_PREFIX,
  COACH_LS_ARCHIVED_THREADS_KEY,
  COACH_LS_JOURNALS_KEY,
  COACH_LS_MIRROR_BY_STATE_KEY,
  COACH_LS_MISTAKE_META_KEY,
  COACH_LS_WEEK_THREAD_META_KEY,
  COACH_LS_WEEK_THREAD_MSGS_KEY,
  COACH_MISTAKE_META_KEY,
  COACH_PLUGIN_ID,
  COACH_WEEK_THREAD_META_KEY,
  COACH_WEEK_THREAD_PREFIX,
  SYNC_CONFIG_FALLBACK_STORAGE_KEY,
  SYNC_CONFIG_KEY,
  SYNC_DIRTY_FALLBACK_STORAGE_KEY,
  SYNC_KNOWN_FALLBACK_STORAGE_KEY,
  SYNC_PLUGIN_ID,
  SYNC_TOMBSTONES_FALLBACK_STORAGE_KEY,
  SYNC_UPLOADED_ASSETS_FALLBACK_STORAGE_KEY,
  sanitizeSyncConfig
} from '../sync/syncStorage';
import { blobToDataUrl, dataUrlToBlob } from './assets';
import {
  normalizeExamSetRecord,
  normalizeQuestionRecord
} from './examSetRepo';
import { normalizeMemoryRecord } from './memoryRepo';
import {
  STUDY_GUIDE_FALLBACK_STORAGE_KEY,
  STUDY_GUIDE_HISTORY_KEY,
  STUDY_GUIDE_PLUGIN_ID
} from './studyGuideRepo';
import {
  PERSONAL_AGENT_META_FALLBACK_STORAGE_KEY,
  PERSONAL_AGENT_META_KEY,
  PERSONAL_AGENT_PLUGIN_ID,
  PERSONAL_AGENT_THREAD_FALLBACK_STORAGE_KEY,
  PERSONAL_AGENT_THREAD_KEY,
  STUDY_PLAN_DATA_KEY,
  STUDY_PLAN_FALLBACK_STORAGE_KEY,
  STUDY_PLAN_PLUGIN_ID
} from './studyPlanRepo';
import {
  db,
  SCHEMA_VERSION,
  type AssetRecord,
  type DeclarativePluginRecord,
  type ExamSetRecord,
  type MemoryRecord,
  type PluginDataRecord,
  type QuestionRecord,
  type RagDocRecord,
  type SessionRecord
} from './database';
import { DEXIE_MIGRATION_FLAG_KEY, ensureDexieReady } from './migration';

export const BACKUP_FORMAT_ID = 'socraticcalc-backup';

export interface SerializedBackupAsset {
  id: string;
  sessionId?: string;
  questionId?: string;
  mimeType: string;
  size: number;
  width?: number;
  height?: number;
  createdAt: string;
  dataUrl: string;
}

export interface SanitizedBackupSettings {
  modelConfig: {
    baseUrl: string;
    model: string;
    demoMode: boolean;
  };
  toneConfig: {
    preset: TutorTonePreset;
    customNote: string;
  };
  enableRag: boolean;
}

export interface SocraticCalcBackupPayload {
  format: typeof BACKUP_FORMAT_ID;
  schemaVersion: number;
  exportedAt: string;
  activeSessionId?: string;
  settings?: SanitizedBackupSettings;
  /** Phase 5.5 顶层可选学科注册表（旧备份缺失时不报错并保留默认学科） */
  subjects?: SubjectDefinition[];
  /** 可选：个人学习管家独立人格与偏好（不含任何 API Key，向后兼容旧备份） */
  personalAgentProfile?: PersonalAgentProfile;
  /** 可选：外观与主题配置（不含任何 API Key，向后兼容旧备份） */
  appearance?: AppearanceConfig;
  tables: {
    sessions: SessionRecord[];
    assets: SerializedBackupAsset[];
    examSets: ExamSetRecord[];
    questions: QuestionRecord[];
    ragDocs: RagDocRecord[];
    mistakes: MistakeItem[];
    memories: MemoryRecord[];
    declarativePlugins: DeclarativePluginRecord[];
    pluginData: PluginDataRecord[];
  };
}

export interface BackupSummary {
  exportedAt: string;
  schemaVersion: number;
  sessionCount: number;
  assetCount: number;
  examSetCount: number;
  questionCount: number;
  ragDocCount: number;
  mistakeCount: number;
  memoryCount: number;
  pluginCount: number;
  flashcardCount: number;
}

export type ParseBackupResult =
  | {
      ok: true;
      payload: SocraticCalcBackupPayload;
      summary: BackupSummary;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * 脱敏设置对象：严格剔除 apiKey，仅保留模型非敏感参数、语气配置与 RAG 开关
 */
export function sanitizeSettingsForBackup(
  settings: AppSettings
): SanitizedBackupSettings {
  return {
    modelConfig: {
      baseUrl: settings.modelConfig.baseUrl,
      model: settings.modelConfig.model,
      demoMode: false
    },
    toneConfig: {
      preset: settings.toneConfig.preset,
      customNote: settings.toneConfig.customNote
    },
    enableRag: settings.enableRag
  };
}

/**
 * 构建去敏全量备份载荷：
 * 1. 导出前必须先执行 syncMistakesFromLocalStorageToDexie()，保证反映成员 B 删改权威状态
 * 2. 强制排除 apiKey 以及独立存储键 socraticcalc_search_config_v1（含 bochaApiKey / tavilyApiKey），绝不将任何密钥写入导出文件
 */
export async function buildFullBackupPayload(): Promise<SocraticCalcBackupPayload> {
  const ready = await ensureDexieReady();
  const syncedMistakes = await syncMistakesFromLocalStorageToDexie();

  const currentSettings = loadAppSettings();
  const sanitizedSettings = sanitizeSettingsForBackup(currentSettings);

  let activeSessionId: string | undefined;
  try {
    activeSessionId =
      window.localStorage.getItem(CHAT_ACTIVE_SESSION_KEY) ?? undefined;
  } catch {
    activeSessionId = undefined;
  }

  const currentAgentProfile = loadPersonalAgentProfile();
  const currentAppearance = loadAppearanceConfig();

  if (!ready.ok || ready.fallbackToLocalStorage) {
    return {
      format: BACKUP_FORMAT_ID,
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      activeSessionId,
      settings: sanitizedSettings,
      subjects: loadSubjects(),
      personalAgentProfile: currentAgentProfile,
      appearance: currentAppearance,
      tables: {
        sessions: [],
        assets: [],
        examSets: [],
        questions: [],
        ragDocs: [],
        mistakes: syncedMistakes,
        memories: [],
        declarativePlugins: [],
        pluginData: []
      }
    };
  }

  const [
    sessions,
    rawAssets,
    examSets,
    questions,
    ragDocs,
    mistakes,
    memories,
    declarativePlugins,
    pluginData
  ] = await Promise.all([
    db.sessions.toArray(),
    db.assets.toArray(),
    db.examSets.toArray(),
    db.questions.toArray(),
    db.ragDocs.toArray(),
    db.mistakes.toArray(),
    db.memories.toArray(),
    db.declarativePlugins.toArray(),
    db.pluginData.toArray()
  ]);

  const serializedAssets: SerializedBackupAsset[] = [];
  for (const asset of rawAssets) {
    try {
      const dataUrl = await blobToDataUrl(asset.blob);
      serializedAssets.push({
        id: asset.id,
        sessionId: asset.sessionId,
        questionId: asset.questionId,
        mimeType: asset.mimeType,
        size: asset.size,
        width: asset.width,
        height: asset.height,
        createdAt: asset.createdAt,
        dataUrl
      });
    } catch {
      // 跳过损坏的资源，保证主数据完整导出
    }
  }

  return {
    format: BACKUP_FORMAT_ID,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    activeSessionId,
    settings: sanitizedSettings,
    subjects: loadSubjects(),
    personalAgentProfile: currentAgentProfile,
    appearance: currentAppearance,
    tables: {
      sessions,
      assets: serializedAssets,
      examSets,
      questions,
      ragDocs,
      mistakes: mistakes.length > 0 || syncedMistakes.length === 0 ? mistakes : syncedMistakes,
      memories,
      declarativePlugins,
      pluginData
    }
  };
}

export async function exportFullBackupJson(): Promise<{
  fileName: string;
  bytes: number;
  summary: BackupSummary;
}> {
  const payload = await buildFullBackupPayload();
  const stamp = payload.exportedAt.slice(0, 10);
  const fileName = sanitizeExportFilename(
    `socraticcalc-backup-${stamp}`,
    '.json'
  );
  const jsonText = JSON.stringify(payload, null, 2);

  const result = await exportFile({
    content: jsonText,
    fileName,
    mimeType: 'application/json;charset=utf-8',
    shareTitle: 'SocraticCalc 全量备份'
  });

  const flashcardCount = payload.tables.pluginData.filter(
    (row) => row.pluginId === 'builtin-flashcards' && row.key.startsWith('card:')
  ).length;

  return {
    fileName: result.fileName,
    bytes: result.bytes,
    summary: {
      exportedAt: payload.exportedAt,
      schemaVersion: payload.schemaVersion,
      sessionCount: payload.tables.sessions.length,
      assetCount: payload.tables.assets.length,
      examSetCount: payload.tables.examSets.length,
      questionCount: payload.tables.questions.length,
      ragDocCount: payload.tables.ragDocs.length,
      mistakeCount: payload.tables.mistakes.length,
      memoryCount: payload.tables.memories.length,
      pluginCount: payload.tables.declarativePlugins.length,
      flashcardCount
    }
  };
}

export function parseAndValidateBackupJson(rawText: string): ParseBackupResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      error: '所选文件不是有效的 JSON 格式，请检查备份文件是否完整。'
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: '备份文件结构异常：根节点必须是 JSON 对象。' };
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.format !== BACKUP_FORMAT_ID) {
    return {
      ok: false,
      error: '未识别的备份格式标识，请选择 SocraticCalc 导出的全量备份文件。'
    };
  }

  if (
    typeof obj.schemaVersion !== 'number' ||
    !Number.isInteger(obj.schemaVersion) ||
    obj.schemaVersion < 1 ||
    obj.schemaVersion > SCHEMA_VERSION
  ) {
    return {
      ok: false,
      error: `不支持的备份版本号（schemaVersion=${String(obj.schemaVersion)}），当前仅支持 v1~v${SCHEMA_VERSION}。`
    };
  }

  if (!obj.tables || typeof obj.tables !== 'object' || Array.isArray(obj.tables)) {
    return { ok: false, error: '备份文件缺少 tables 数据区。' };
  }

  const rawTables = obj.tables as Record<string, unknown>;
  const rawSessions = Array.isArray(rawTables.sessions) ? rawTables.sessions : [];
  const rawAssets = Array.isArray(rawTables.assets) ? rawTables.assets : [];
  const rawExamSets = Array.isArray(rawTables.examSets) ? rawTables.examSets : [];
  const rawQuestions = Array.isArray(rawTables.questions) ? rawTables.questions : [];
  const rawRagDocs = Array.isArray(rawTables.ragDocs) ? rawTables.ragDocs : [];
  const rawMistakes = Array.isArray(rawTables.mistakes) ? rawTables.mistakes : [];
  const rawMemories = Array.isArray(rawTables.memories) ? rawTables.memories : [];
  const rawPlugins = Array.isArray(rawTables.declarativePlugins)
    ? rawTables.declarativePlugins
    : [];
  const rawPluginData = Array.isArray(rawTables.pluginData)
    ? rawTables.pluginData
    : [];

  const sessions: SessionRecord[] = [];
  for (const item of rawSessions) {
    const normalized: ChatSession | null = normalizeSession(item);
    if (!normalized) continue;
    const extra = item as Record<string, unknown>;
    sessions.push({
      ...normalized,
      examSetId:
        typeof extra.examSetId === 'string' ? extra.examSetId : undefined,
      questionId:
        typeof extra.questionId === 'string' ? extra.questionId : undefined
    });
  }

  const assets: SerializedBackupAsset[] = [];
  for (const item of rawAssets) {
    if (!item || typeof item !== 'object') continue;
    const asset = item as Record<string, unknown>;
    if (
      typeof asset.id === 'string' &&
      asset.id.trim() &&
      typeof asset.dataUrl === 'string' &&
      asset.dataUrl.startsWith('data:')
    ) {
      assets.push({
        id: asset.id.trim(),
        sessionId:
          typeof asset.sessionId === 'string' ? asset.sessionId : undefined,
        questionId:
          typeof asset.questionId === 'string' ? asset.questionId : undefined,
        mimeType:
          typeof asset.mimeType === 'string' ? asset.mimeType : 'image/jpeg',
        size: typeof asset.size === 'number' ? asset.size : 0,
        width: typeof asset.width === 'number' ? asset.width : undefined,
        height: typeof asset.height === 'number' ? asset.height : undefined,
        createdAt:
          typeof asset.createdAt === 'string'
            ? asset.createdAt
            : new Date().toISOString(),
        dataUrl: asset.dataUrl
      });
    }
  }

  const examSets: ExamSetRecord[] = rawExamSets
    .map(normalizeExamSetRecord)
    .filter((item): item is ExamSetRecord => item !== null);

  const questions: QuestionRecord[] = rawQuestions
    .map(normalizeQuestionRecord)
    .filter((item): item is QuestionRecord => item !== null);

  const ragDocs: RagDocRecord[] = [];
  for (const item of rawRagDocs) {
    const doc = normalizeExamDocument(item);
    if (!doc) continue;
    const rawDoc = item as Record<string, unknown>;
    ragDocs.push({
      ...doc,
      subjectId:
        typeof rawDoc.subjectId === 'string' && rawDoc.subjectId.trim()
          ? rawDoc.subjectId.trim()
          : undefined,
      updatedAt: doc.uploadedAt || new Date().toISOString()
    });
  }

  const mistakes = rawMistakes
    .map(normalizeMistakeItem)
    .filter((m): m is MistakeItem => m !== null);

  const memories: MemoryRecord[] = rawMemories
    .map(normalizeMemoryRecord)
    .filter((item): item is NonNullable<ReturnType<typeof normalizeMemoryRecord>> => item !== null)
    .map((item) => ({
      id: item.id,
      kind: item.kind,
      topic: item.topic,
      insight: item.insight,
      content: `${item.topic}：${item.insight}`,
      subject: item.subject,
      subjectId: item.subjectId,
      tags: item.tags,
      enabled: item.enabled,
      sourceSessionId: item.sourceSessionId,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt
    }));

  const declarativePlugins: DeclarativePluginRecord[] = [];
  for (const item of rawPlugins) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const p = item as Record<string, unknown>;
    if (
      typeof p.id === 'string' &&
      p.id.trim() &&
      typeof p.type === 'string' &&
      typeof p.name === 'string'
    ) {
      declarativePlugins.push({
        id: p.id.trim(),
        type: p.type,
        name: p.name,
        enabled: typeof p.enabled === 'boolean' ? p.enabled : true,
        config:
          p.config && typeof p.config === 'object' && !Array.isArray(p.config)
            ? (p.config as Record<string, unknown>)
            : undefined,
        updatedAt:
          typeof p.updatedAt === 'string' && p.updatedAt
            ? p.updatedAt
            : new Date().toISOString()
      });
    }
  }

  const pluginData: PluginDataRecord[] = [];
  for (const item of rawPluginData) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const d = item as Record<string, unknown>;
    if (
      typeof d.pluginId === 'string' &&
      d.pluginId.trim() &&
      typeof d.key === 'string' &&
      d.key.trim()
    ) {
      pluginData.push({
        pluginId: d.pluginId.trim(),
        key: d.key.trim(),
        value: d.value,
        updatedAt:
          typeof d.updatedAt === 'string' && d.updatedAt
            ? d.updatedAt
            : new Date().toISOString()
      });
    }
  }

  const flashcardCount = pluginData.filter(
    (row) => row.pluginId === 'builtin-flashcards' && row.key.startsWith('card:')
  ).length;

  const exportedAt =
    typeof obj.exportedAt === 'string' && obj.exportedAt.trim()
      ? obj.exportedAt.trim()
      : new Date().toISOString();

  const payload: SocraticCalcBackupPayload = {
    format: BACKUP_FORMAT_ID,
    schemaVersion: obj.schemaVersion,
    exportedAt,
    activeSessionId:
      typeof obj.activeSessionId === 'string' ? obj.activeSessionId : undefined,
    settings:
      obj.settings && typeof obj.settings === 'object'
        ? (obj.settings as SanitizedBackupSettings)
        : undefined,
    subjects: Array.isArray(obj.subjects)
      ? normalizeSubjects(obj.subjects)
      : undefined,
    personalAgentProfile:
      obj.personalAgentProfile &&
      typeof obj.personalAgentProfile === 'object' &&
      !Array.isArray(obj.personalAgentProfile)
        ? sanitizePersonalAgentProfile(obj.personalAgentProfile)
        : undefined,
    appearance:
      obj.appearance &&
      typeof obj.appearance === 'object' &&
      !Array.isArray(obj.appearance)
        ? (obj.appearance as AppearanceConfig)
        : undefined,
    tables: {
      sessions,
      assets,
      examSets,
      questions,
      ragDocs,
      mistakes,
      memories,
      declarativePlugins,
      pluginData
    }
  };

  return {
    ok: true,
    payload,
    summary: {
      exportedAt,
      schemaVersion: payload.schemaVersion,
      sessionCount: sessions.length,
      assetCount: assets.length,
      examSetCount: examSets.length,
      questionCount: questions.length,
      ragDocCount: ragDocs.length,
      mistakeCount: mistakes.length,
      memoryCount: memories.length,
      pluginCount: declarativePlugins.length,
      flashcardCount
    }
  };
}

/**
 * 将恢复后的 pluginData 同步回写（或清理）所有 localStorage 镜像键，
 * 防止本机较新的旧 localStorage 缓存反客为主覆盖刚恢复的备份数据
 */
export function syncBackupMirrorsToLocalStorage(
  pluginData: ReadonlyArray<PluginDataRecord>
): void {
  if (typeof window === 'undefined') return;
  const findRow = (pluginId: string, key: string) =>
    pluginData.find((r) => r.pluginId === pluginId && r.key === key);

  const setOrRemove = (storageKey: string, value: unknown | null) => {
    try {
      if (value === null) {
        window.localStorage.removeItem(storageKey);
      } else {
        window.localStorage.setItem(storageKey, JSON.stringify(value));
      }
    } catch {
      // 忽略隐私模式或配额异常
    }
  };

  const planRow = findRow(STUDY_PLAN_PLUGIN_ID, STUDY_PLAN_DATA_KEY);
  setOrRemove(
    STUDY_PLAN_FALLBACK_STORAGE_KEY,
    planRow?.value && typeof planRow.value === 'object' ? planRow.value : null
  );

  const threadRow = findRow(PERSONAL_AGENT_PLUGIN_ID, PERSONAL_AGENT_THREAD_KEY);
  setOrRemove(
    PERSONAL_AGENT_THREAD_FALLBACK_STORAGE_KEY,
    threadRow && Array.isArray(threadRow.value)
      ? {
          messages: threadRow.value,
          updatedAt: threadRow.updatedAt || new Date().toISOString()
        }
      : null
  );

  const metaRow = findRow(PERSONAL_AGENT_PLUGIN_ID, PERSONAL_AGENT_META_KEY);
  setOrRemove(
    PERSONAL_AGENT_META_FALLBACK_STORAGE_KEY,
    metaRow?.value && typeof metaRow.value === 'object' ? metaRow.value : null
  );

  const guideRow = findRow(STUDY_GUIDE_PLUGIN_ID, STUDY_GUIDE_HISTORY_KEY);
  setOrRemove(
    STUDY_GUIDE_FALLBACK_STORAGE_KEY,
    guideRow && Array.isArray(guideRow.value)
      ? {
          items: guideRow.value,
          updatedAt: guideRow.updatedAt || new Date().toISOString()
        }
      : null
  );

  // 刷新全部 10 个每日学习教练 localStorage 镜像（含 exam_locks 与 journals，防旧缓存反客为主）
  for (const [stateKey, lsKey] of Object.entries(COACH_LS_MIRROR_BY_STATE_KEY)) {
    const row = findRow(COACH_PLUGIN_ID, stateKey);
    setOrRemove(lsKey, row && row.value !== undefined ? row.value : null);
  }

  const mistakeMetaRow = findRow(COACH_PLUGIN_ID, COACH_MISTAKE_META_KEY);
  setOrRemove(
    COACH_LS_MISTAKE_META_KEY,
    mistakeMetaRow?.value &&
      typeof mistakeMetaRow.value === 'object' &&
      !Array.isArray(mistakeMetaRow.value)
      ? mistakeMetaRow.value
      : null
  );

  const journalMap: Record<string, unknown> = {};
  for (const row of pluginData) {
    if (
      row.pluginId === COACH_PLUGIN_ID &&
      row.key.startsWith(COACH_JOURNAL_KEY_PREFIX) &&
      row.value &&
      typeof row.value === 'object' &&
      !Array.isArray(row.value)
    ) {
      const val = row.value as Record<string, unknown>;
      const dateKey =
        typeof val.date === 'string' && val.date.trim()
          ? val.date.trim()
          : row.key.slice(COACH_JOURNAL_KEY_PREFIX.length).trim();
      if (dateKey) {
        journalMap[dateKey] = row.value;
      }
    }
  }
  const sortedJournalDates = Object.keys(journalMap).sort();
  if (sortedJournalDates.length > 21) {
    for (const oldDate of sortedJournalDates.slice(0, sortedJournalDates.length - 21)) {
      delete journalMap[oldDate];
    }
  }
  setOrRemove(
    COACH_LS_JOURNALS_KEY,
    Object.keys(journalMap).length > 0 ? journalMap : null
  );

  const weekMetaRow = findRow(COACH_PLUGIN_ID, COACH_WEEK_THREAD_META_KEY);
  setOrRemove(
    COACH_LS_WEEK_THREAD_META_KEY,
    weekMetaRow?.value &&
      typeof weekMetaRow.value === 'object' &&
      !Array.isArray(weekMetaRow.value)
      ? weekMetaRow.value
      : null
  );

  const weekMsgsMap: Record<string, unknown[]> = {};
  for (const row of pluginData) {
    if (
      row.pluginId === COACH_PLUGIN_ID &&
      row.key.startsWith(COACH_WEEK_THREAD_PREFIX) &&
      Array.isArray(row.value)
    ) {
      const weekCode = row.key.slice(COACH_WEEK_THREAD_PREFIX.length).trim();
      if (weekCode) {
        weekMsgsMap[weekCode] = row.value;
      }
    }
  }
  setOrRemove(
    COACH_LS_WEEK_THREAD_MSGS_KEY,
    Object.keys(weekMsgsMap).length > 0 ? weekMsgsMap : null
  );

  const archivedThreadsRow = findRow(COACH_PLUGIN_ID, COACH_ARCHIVED_THREADS_KEY);
  setOrRemove(
    COACH_LS_ARCHIVED_THREADS_KEY,
    archivedThreadsRow && Array.isArray(archivedThreadsRow.value)
      ? archivedThreadsRow.value
      : null
  );

  // 清理/重置 builtin-sync 本地镜像，避免恢复旧备份后残留脏游标/已上传清单导致漏同步或覆盖冲突
  setOrRemove(SYNC_DIRTY_FALLBACK_STORAGE_KEY, null);
  setOrRemove(SYNC_KNOWN_FALLBACK_STORAGE_KEY, null);
  setOrRemove(SYNC_TOMBSTONES_FALLBACK_STORAGE_KEY, null);
  setOrRemove(SYNC_UPLOADED_ASSETS_FALLBACK_STORAGE_KEY, null);

  try {
    const rawSyncCfg = window.localStorage.getItem(SYNC_CONFIG_FALLBACK_STORAGE_KEY);
    if (rawSyncCfg) {
      const cfg = sanitizeSyncConfig(JSON.parse(rawSyncCfg));
      if (cfg.enabled) {
        setOrRemove(SYNC_CONFIG_FALLBACK_STORAGE_KEY, {
          ...cfg,
          lastPulledSeq: 0,
          lastSyncedAt: undefined,
          updatedAt: new Date().toISOString()
        });
      } else {
        setOrRemove(SYNC_CONFIG_FALLBACK_STORAGE_KEY, null);
      }
    }
  } catch {
    setOrRemove(SYNC_CONFIG_FALLBACK_STORAGE_KEY, null);
  }
}

/**
 * 确认后覆盖恢复 Dexie 全量数据，同时保留本机当前 API Key 不被清空，并同步回写 socraticcalc_mistakes_v1 及全部 localStorage 镜像
 */
export async function restoreFromBackupPayload(
  payload: SocraticCalcBackupPayload
): Promise<AppSettings> {
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    throw new Error('当前浏览器环境不支持 IndexedDB，无法执行全量恢复。');
  }

  const restoredAssets: AssetRecord[] = [];
  for (const item of payload.tables.assets) {
    try {
      const { blob, mimeType } = dataUrlToBlob(item.dataUrl);
      restoredAssets.push({
        id: item.id,
        sessionId: item.sessionId,
        questionId: item.questionId,
        mimeType: item.mimeType || mimeType,
        size: blob.size,
        width: item.width,
        height: item.height,
        blob,
        createdAt: item.createdAt
      });
    } catch {
      // 跳过损坏资源
    }
  }

  const existingSyncConfigRow = await db.pluginData.get([
    SYNC_PLUGIN_ID,
    SYNC_CONFIG_KEY
  ]);
  const nonSyncPluginData = payload.tables.pluginData.filter(
    (row) => row.pluginId !== SYNC_PLUGIN_ID
  );

  await db.transaction(
    'rw',
    [
      db.sessions,
      db.assets,
      db.examSets,
      db.questions,
      db.ragDocs,
      db.mistakes,
      db.memories,
      db.declarativePlugins,
      db.pluginData
    ],
    async () => {
      await Promise.all([
        db.sessions.clear(),
        db.assets.clear(),
        db.examSets.clear(),
        db.questions.clear(),
        db.ragDocs.clear(),
        db.memories.clear(),
        db.declarativePlugins.clear(),
        db.pluginData.clear()
      ]);

      if (payload.tables.sessions.length > 0) {
        await db.sessions.bulkPut(payload.tables.sessions);
      }
      if (restoredAssets.length > 0) {
        await db.assets.bulkPut(restoredAssets);
      }
      if (payload.tables.examSets.length > 0) {
        await db.examSets.bulkPut(payload.tables.examSets);
      }
      if (payload.tables.questions.length > 0) {
        await db.questions.bulkPut(payload.tables.questions);
      }
      if (payload.tables.ragDocs.length > 0) {
        await db.ragDocs.bulkPut(payload.tables.ragDocs);
      }
      if (payload.tables.memories.length > 0) {
        await db.memories.bulkPut(payload.tables.memories);
      }
      if (payload.tables.declarativePlugins.length > 0) {
        await db.declarativePlugins.bulkPut(payload.tables.declarativePlugins);
      }
      if (nonSyncPluginData.length > 0) {
        await db.pluginData.bulkPut(nonSyncPluginData);
      }
      if (existingSyncConfigRow?.value) {
        const currentSyncCfg = sanitizeSyncConfig(existingSyncConfigRow.value);
        if (currentSyncCfg.enabled) {
          const resetUpdatedAt = new Date().toISOString();
          await db.pluginData.put({
            pluginId: SYNC_PLUGIN_ID,
            key: SYNC_CONFIG_KEY,
            value: {
              ...currentSyncCfg,
              lastPulledSeq: 0,
              lastSyncedAt: undefined,
              updatedAt: resetUpdatedAt
            },
            updatedAt: resetUpdatedAt
          });
        }
      }
    }
  );

  await replaceAllMistakesFromBackup(payload.tables.mistakes);
  syncBackupMirrorsToLocalStorage(nonSyncPluginData);

  try {
    window.localStorage.setItem(DEXIE_MIGRATION_FLAG_KEY, '1');
    if (payload.activeSessionId) {
      window.localStorage.setItem(
        CHAT_ACTIVE_SESSION_KEY,
        payload.activeSessionId
      );
    } else if (payload.tables.sessions[0]?.id) {
      window.localStorage.setItem(
        CHAT_ACTIVE_SESSION_KEY,
        payload.tables.sessions[0].id
      );
    }
  } catch {
    // 忽略局部写入异常
  }

  const currentSettings = loadAppSettings();
  const nextSettings: AppSettings = payload.settings
    ? {
        modelConfig: {
          baseUrl:
            typeof payload.settings.modelConfig?.baseUrl === 'string'
              ? payload.settings.modelConfig.baseUrl
              : currentSettings.modelConfig.baseUrl,
          apiKey: currentSettings.modelConfig.apiKey,
          model:
            typeof payload.settings.modelConfig?.model === 'string'
              ? payload.settings.modelConfig.model
              : currentSettings.modelConfig.model,
          demoMode: false
        },
        toneConfig: {
          preset:
            payload.settings.toneConfig?.preset ??
            currentSettings.toneConfig.preset,
          customNote: clampCustomNote(
            payload.settings.toneConfig?.customNote ??
              currentSettings.toneConfig.customNote,
            MAX_CUSTOM_TONE_LENGTH
          )
        },
        enableRag:
          typeof payload.settings.enableRag === 'boolean'
            ? payload.settings.enableRag
            : currentSettings.enableRag
      }
    : currentSettings;

  saveAppSettings(nextSettings);
  if (Array.isArray(payload.subjects)) {
    saveSubjects(payload.subjects);
  }
  if (payload.personalAgentProfile) {
    savePersonalAgentProfile(payload.personalAgentProfile);
  }
  if (payload.appearance) {
    saveAppearanceConfig(payload.appearance);
  }
  return nextSettings;
}
