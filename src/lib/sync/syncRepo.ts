/**
 * 端侧同步状态仓储与细粒度分片映射层（v3-personal 统一兼容入口）
 * - 拆分后：元数据读写归入 syncStorage.ts，远端分域合并落盘归入 syncApplyRemote.ts
 * - 本文件负责本地业务数据拆片（decompose / diff / collect）并完整 re-export 既有公开符号，100% 向后兼容
 */

import {
  CHAT_SESSIONS_STORAGE_KEY,
  normalizeSession,
  type ChatSession
} from '../../components/chat/chatStorage';
import { loadAppSettings } from '../../components/settings/settingsStorage';
import { syncMistakesFromLocalStorageToDexie } from '../../services/mistakeStorage';
import type {
  CoachJournalRecord,
  CoachWeeklyThreadMeta,
  MistakeCoachMeta
} from '../../types/coach';
import type { FlashcardItem } from '../../types/flashcard';
import type { MistakeItem } from '../../types/mistake';
import type {
  DailyTodoItem,
  PersonalAgentMessage,
  PersonalAgentProfile,
  PersonalAgentThreadMeta,
  StudyDeadlineItem
} from '../../types/personalAgent';
import type { AppearanceConfig } from '../../types/personalization';
import type { SubjectDefinition } from '../../types/subject';
import type { SyncDirtyEntry, SyncDomain } from '../../types/sync';
import { loadPersonalAgentProfile } from '../agent/personalAgentProfile';
import {
  sanitizeSettingsForBackup,
  type SanitizedBackupSettings
} from '../db/backup';
import { isLegacyDemoRecord } from '../db/legacyDemoCleanup';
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
  type SavedStudyGuideRecord
} from '../db/studyGuideRepo';
import {
  loadPersonalAgentMeta,
  loadPersonalAgentThread,
  loadStudyPlan
} from '../db/studyPlanRepo';
import { listFlashcards } from '../plugins/flashcardService';
import { loadSubjects } from '../subjects/subjectStorage';
import {
  loadTutorGuidanceMode,
  type TutorGuidanceMode
} from '../prompts/tutorModeStorage';
import { loadAppearanceConfig } from '../theme/appearanceStorage';
import { compactDirtyQueue } from './mergeEngine';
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
  COACH_STATE_KEYS,
  COACH_WEEK_THREAD_META_KEY,
  COACH_WEEK_THREAD_PREFIX,
  computeRecordFingerprint,
  readLsJson,
  sanitizeSessionForSync,
  syncCompositeKey,
  type KnownRecordsMap,
  type LocalSyncRecordSnapshot
} from './syncStorage';

export * from './syncApplyRemote';
export * from './syncStorage';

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
  coachWeekThreads?: Array<{
    weekCode: string;
    messages: PersonalAgentMessage[];
    updatedAt: string;
  }>;
  coachWeekThreadMeta?: {
    meta: CoachWeeklyThreadMeta;
    updatedAt: string;
  } | null;
  coachArchivedWeeks?: {
    items: Array<{
      meta: CoachWeeklyThreadMeta;
      messages: PersonalAgentMessage[];
    }>;
    updatedAt: string;
  } | null;
  personalAgentThread?: {
    messages: PersonalAgentMessage[];
    clearedAt?: string;
    updatedAt: string;
  } | null;
  personalAgentMeta?: {
    meta: PersonalAgentThreadMeta;
    updatedAt: string;
  } | null;
  personalAgentProfile: PersonalAgentProfile;
  appearance: AppearanceConfig;
  subjects: SubjectDefinition[];
  sanitizedSettings: SanitizedBackupSettings;
  tutorMode?: TutorGuidanceMode;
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
  const push = (
    domain: SyncDomain,
    recordId: string,
    updatedAt: string,
    value: unknown
  ) => {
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
    if (isLegacyDemoRecord('mistake', m.id)) continue;
    push('mistake', m.id, m.createdAt, m);
  }

  for (const c of bundle.flashcards) {
    push('flashcard', c.id, c.updatedAt || c.createdAt, c);
  }

  for (const mem of bundle.memories) {
    push('memory', mem.id, mem.updatedAt || mem.createdAt, mem);
  }

  for (const doc of bundle.ragDocs) {
    if (doc.isPreset || isLegacyDemoRecord('rag_doc', doc.id)) continue;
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
    if (isLegacyDemoRecord('mistake_meta', meta.mistakeId)) continue;
    push('mistake_meta', meta.mistakeId, meta.updatedAt, meta);
  }

  for (const thread of bundle.coachWeekThreads ?? []) {
    push('coach_thread', `week:${thread.weekCode}`, thread.updatedAt, {
      weekCode: thread.weekCode,
      messages: thread.messages
    });
  }

  if (bundle.coachWeekThreadMeta) {
    push(
      'coach_thread',
      'week_meta',
      bundle.coachWeekThreadMeta.updatedAt,
      bundle.coachWeekThreadMeta.meta
    );
  }

  if (bundle.coachArchivedWeeks && bundle.coachArchivedWeeks.items.length > 0) {
    push(
      'coach_thread',
      'archived_weeks',
      bundle.coachArchivedWeeks.updatedAt,
      bundle.coachArchivedWeeks.items
    );
  }

  if (
    bundle.personalAgentThread &&
    (bundle.personalAgentThread.messages.length > 0 ||
      Boolean(bundle.personalAgentThread.clearedAt))
  ) {
    push(
      'coach_thread',
      'general_thread',
      bundle.personalAgentThread.updatedAt,
      {
        messages: bundle.personalAgentThread.messages,
        ...(bundle.personalAgentThread.clearedAt
          ? { clearedAt: bundle.personalAgentThread.clearedAt }
          : {})
      }
    );
  }

  if (
    bundle.personalAgentMeta &&
    (Boolean(bundle.personalAgentMeta.meta.contextSummary) ||
      Boolean(bundle.personalAgentMeta.meta.clearedAt) ||
      Boolean(bundle.personalAgentMeta.meta.lastBriefingDate))
  ) {
    push(
      'coach_thread',
      'general_meta',
      bundle.personalAgentMeta.updatedAt,
      bundle.personalAgentMeta.meta
    );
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
  if (bundle.tutorMode) {
    push('profile', 'tutor_mode', '1970-01-01T00:00:00.000Z', {
      mode: bundle.tutorMode
    });
  }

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
  const {
    current,
    known,
    existingDirty,
    nowIso = new Date().toISOString()
  } = params;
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
export async function collectLocalSyncRecords(): Promise<
  LocalSyncRecordSnapshot[]
> {
  const ready = await ensureDexieReady();
  const syncedMistakes = await syncMistakesFromLocalStorageToDexie();
  const studyPlan = await loadStudyPlan();
  const flashcards = await listFlashcards();
  const studyGuides = await listSavedStudyGuides();
  const [generalAgentMessages, generalAgentMeta] = await Promise.all([
    loadPersonalAgentThread(),
    loadPersonalAgentMeta()
  ]);
  const sanitizedSettings = sanitizeSettingsForBackup(loadAppSettings());
  const personalAgentProfile = loadPersonalAgentProfile();
  const appearance = loadAppearanceConfig();
  const subjects = loadSubjects();
  const tutorMode = loadTutorGuidanceMode();

  let sessions: SessionRecord[] = [];
  let memories: MemoryRecord[] = [];
  let ragDocs: RagDocRecord[] = [];
  let declarativePlugins: DeclarativePluginRecord[] = [];
  const coachStateRows: Array<{
    key: string;
    value: unknown;
    updatedAt: string;
  }> = [];
  const coachJournals: CoachJournalRecord[] = [];
  let mistakeCoachMetas: MistakeCoachMeta[] = [];
  const coachWeekThreads: Array<{
    weekCode: string;
    messages: PersonalAgentMessage[];
    updatedAt: string;
  }> = [];
  let coachWeekThreadMeta: {
    meta: CoachWeeklyThreadMeta;
    updatedAt: string;
  } | null = null;
  let coachArchivedWeeks: {
    items: Array<{
      meta: CoachWeeklyThreadMeta;
      messages: PersonalAgentMessage[];
    }>;
    updatedAt: string;
  } | null = null;

  if (ready.ok && !ready.fallbackToLocalStorage) {
    const [dbSessions, dbMemories, dbRagDocs, dbPlugins, coachPluginRows] =
      await Promise.all([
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
      } else if (
        row.key.startsWith(COACH_WEEK_THREAD_PREFIX) &&
        Array.isArray(row.value)
      ) {
        const weekCode = row.key.slice(COACH_WEEK_THREAD_PREFIX.length);
        if (weekCode) {
          coachWeekThreads.push({
            weekCode,
            messages: row.value as PersonalAgentMessage[],
            updatedAt: row.updatedAt
          });
        }
      } else if (
        row.key === COACH_WEEK_THREAD_META_KEY &&
        row.value &&
        typeof row.value === 'object'
      ) {
        coachWeekThreadMeta = {
          meta: row.value as CoachWeeklyThreadMeta,
          updatedAt: row.updatedAt
        };
      } else if (
        row.key === COACH_ARCHIVED_THREADS_KEY &&
        Array.isArray(row.value)
      ) {
        coachArchivedWeeks = {
          items: row.value as Array<{
            meta: CoachWeeklyThreadMeta;
            messages: PersonalAgentMessage[];
          }>,
          updatedAt: row.updatedAt
        };
      }
    }
  } else {
    const lsSessions = readLsJson<unknown[]>(CHAT_SESSIONS_STORAGE_KEY) ?? [];
    sessions = lsSessions
      .map(normalizeSession)
      .filter((s): s is ChatSession => s !== null);

    const nowFallback = new Date().toISOString();
    for (const [stateKey, lsKey] of Object.entries(
      COACH_LS_MIRROR_BY_STATE_KEY
    )) {
      const val = readLsJson<unknown>(lsKey);
      if (val !== null) {
        const updatedAt =
          typeof (val as Record<string, unknown>)?.updatedAt === 'string'
            ? ((val as Record<string, unknown>).updatedAt as string)
            : nowFallback;
        coachStateRows.push({ key: stateKey, value: val, updatedAt });
      }
    }
    const lsJournals =
      readLsJson<Record<string, CoachJournalRecord>>(COACH_LS_JOURNALS_KEY) ??
      {};
    coachJournals.push(...Object.values(lsJournals));
    const lsMetas =
      readLsJson<Record<string, MistakeCoachMeta>>(COACH_LS_MISTAKE_META_KEY) ??
      {};
    mistakeCoachMetas = Object.values(lsMetas);

    const lsThreadMsgs =
      readLsJson<Record<string, PersonalAgentMessage[]>>(
        COACH_LS_WEEK_THREAD_MSGS_KEY
      ) ?? {};
    for (const [weekCode, msgs] of Object.entries(lsThreadMsgs)) {
      if (Array.isArray(msgs)) {
        const lastTs = msgs[msgs.length - 1]?.createdAt || nowFallback;
        coachWeekThreads.push({ weekCode, messages: msgs, updatedAt: lastTs });
      }
    }
    const lsMeta = readLsJson<CoachWeeklyThreadMeta>(
      COACH_LS_WEEK_THREAD_META_KEY
    );
    if (lsMeta) {
      coachWeekThreadMeta = {
        meta: lsMeta,
        updatedAt: lsMeta.updatedAt || nowFallback
      };
    }
    const lsArchived = readLsJson<
      Array<{ meta: CoachWeeklyThreadMeta; messages: PersonalAgentMessage[] }>
    >(COACH_LS_ARCHIVED_THREADS_KEY);
    if (Array.isArray(lsArchived) && lsArchived.length > 0) {
      coachArchivedWeeks = {
        items: lsArchived,
        updatedAt: lsArchived[0]?.meta?.updatedAt || nowFallback
      };
    }
  }

  const lastGeneralMsgTs =
    generalAgentMessages[generalAgentMessages.length - 1]?.createdAt || '';
  const generalThreadUpdatedAt =
    [lastGeneralMsgTs, generalAgentMeta.clearedAt || '', generalAgentMeta.updatedAt || '']
      .filter(Boolean)
      .sort()
      .pop() || new Date().toISOString();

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
    coachWeekThreads,
    coachWeekThreadMeta,
    coachArchivedWeeks,
    personalAgentThread:
      generalAgentMessages.length > 0 || Boolean(generalAgentMeta.clearedAt)
        ? {
            messages: generalAgentMessages,
            clearedAt: generalAgentMeta.clearedAt,
            updatedAt: generalThreadUpdatedAt
          }
        : null,
    personalAgentMeta:
      Boolean(generalAgentMeta.contextSummary) ||
      Boolean(generalAgentMeta.clearedAt) ||
      Boolean(generalAgentMeta.lastBriefingDate)
        ? {
            meta: generalAgentMeta,
            updatedAt: generalAgentMeta.updatedAt
          }
        : null,
    personalAgentProfile,
    appearance,
    subjects,
    sanitizedSettings,
    tutorMode
  });
}
