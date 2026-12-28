/**
 * 远端解密同步记录分域合并落盘器（v3-personal）
 * - 将 13 个业务域按单一职责拆为独立子处理器，统一落盘 Dexie + 刷新 localStorage 镜像
 * - 完整支持首次加入已有 Vault 防反冲（preferRemoteIfFreshLocal）与删除墓碑防复活
 */

import { normalizeSession } from '../../components/chat/chatStorage';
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
  CoachState,
  CoachWeeklyThreadMeta,
  MistakeCoachMeta
} from '../../types/coach';
import type { FlashcardItem } from '../../types/flashcard';
import type { MistakeItem } from '../../types/mistake';
import type {
  DailyTodoItem,
  PersonalAgentMessage,
  PersonalAgentThreadMeta,
  StudyDeadlineItem
} from '../../types/personalAgent';
import type { AppearanceConfig } from '../../types/personalization';
import type { SyncDomain } from '../../types/sync';
import {
  sanitizePersonalAgentProfile,
  savePersonalAgentProfile
} from '../agent/personalAgentProfile';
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
  STUDY_GUIDE_FALLBACK_STORAGE_KEY,
  STUDY_GUIDE_HISTORY_KEY,
  STUDY_GUIDE_PLUGIN_ID,
  type SavedStudyGuideRecord
} from '../db/studyGuideRepo';
import {
  loadPersonalAgentMeta,
  loadPersonalAgentThread,
  loadStudyPlan,
  PERSONAL_AGENT_META_FALLBACK_STORAGE_KEY,
  PERSONAL_AGENT_META_KEY,
  PERSONAL_AGENT_PLUGIN_ID,
  PERSONAL_AGENT_THREAD_FALLBACK_STORAGE_KEY,
  PERSONAL_AGENT_THREAD_KEY,
  saveStudyPlan
} from '../db/studyPlanRepo';
import {
  FLASHCARD_KEY_PREFIX,
  FLASHCARD_PLUGIN_ID
} from '../plugins/flashcardService';
import { normalizeExamDocument } from '../rag/examStorage';
import { normalizeSubjects, saveSubjects } from '../subjects/subjectStorage';
import {
  sanitizeTutorGuidanceMode,
  saveTutorGuidanceMode
} from '../prompts/tutorModeStorage';
import { saveAppearanceConfig } from '../theme/appearanceStorage';
import {
  isFreshDefaultCoachJournal,
  isFreshDefaultCoachState,
  mergeCoachJournalRecord,
  mergeFlashcardRecord,
  mergeLwwRecord,
  mergeMistakeCoachMetaRecord,
  mergePersonalAgentMessagesRecord,
  mergeSessionRecord
} from './mergeEngine';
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
  writeLsJson,
  type TombstonesMap
} from './syncStorage';

export interface ApplyRemoteSyncRecordParams {
  domain: SyncDomain;
  recordId: string;
  updatedAt: string;
  deleted: boolean;
  value: unknown;
  tombstones: TombstonesMap;
  /** 新设备首次加入已有 Vault（lastPulledSeq === 0）时为 true：本机未改动的空白默认态优先采纳远端，防止反冲老设备 */
  preferRemoteIfFreshLocal?: boolean;
}

export interface ApplyRemoteSyncRecordResult {
  changedLocal: boolean;
  needsPushBack: boolean;
  resultingFingerprint?: string;
  resultingUpdatedAt: string;
  resultingDeleted: boolean;
}

interface ApplyDomainContext {
  recordId: string;
  updatedAt: string;
  deleted: boolean;
  value: unknown;
  tombstones: TombstonesMap;
  preferRemoteIfFreshLocal: boolean;
  useDexie: boolean;
  compKey: string;
  makeLocalDeletedWrap: <T>() => {
    value: T | null;
    updatedAt: string;
    deleted: true;
  } | null;
}

async function applySessionRecord(
  ctx: ApplyDomainContext
): Promise<ApplyRemoteSyncRecordResult> {
  const { recordId, updatedAt, deleted, value, tombstones, useDexie, compKey } =
    ctx;
  const existing = useDexie ? (await db.sessions.get(recordId)) ?? null : null;
  const localWrap = existing
    ? { value: existing, updatedAt: existing.updatedAt, deleted: false }
    : ctx.makeLocalDeletedWrap<SessionRecord>();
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
      resultingFingerprint: existing
        ? computeRecordFingerprint(sanitizeSessionForSync(existing))
        : undefined,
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

async function applyMistakeRecord(
  ctx: ApplyDomainContext
): Promise<ApplyRemoteSyncRecordResult> {
  const { recordId, updatedAt, deleted, value, tombstones, compKey } = ctx;
  const allMistakes = await syncMistakesFromLocalStorageToDexie();
  const existing = allMistakes.find((m) => m.id === recordId) ?? null;
  const localWrap = existing
    ? { value: existing, updatedAt: existing.createdAt, deleted: false }
    : ctx.makeLocalDeletedWrap<MistakeItem>();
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
      resultingFingerprint: existing
        ? computeRecordFingerprint(existing)
        : undefined,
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

async function applyFlashcardRecord(
  ctx: ApplyDomainContext
): Promise<ApplyRemoteSyncRecordResult> {
  const { recordId, updatedAt, deleted, value, tombstones, useDexie, compKey } =
    ctx;
  const key = `${FLASHCARD_KEY_PREFIX}${recordId}`;
  const existingRow = useDexie
    ? await db.pluginData.get([FLASHCARD_PLUGIN_ID, key])
    : undefined;
  const existing = (existingRow?.value as FlashcardItem | undefined) ?? null;
  const localWrap = existing
    ? { value: existing, updatedAt: existing.updatedAt, deleted: false }
    : ctx.makeLocalDeletedWrap<FlashcardItem>();
  const remoteCard =
    !deleted && value && typeof value === 'object'
      ? (value as FlashcardItem)
      : null;

  const outcome = mergeFlashcardRecord(localWrap, {
    value: remoteCard,
    updatedAt,
    deleted: deleted || !remoteCard
  });

  if (outcome.winner === 'local') {
    return {
      changedLocal: false,
      needsPushBack: outcome.needsPushBack,
      resultingFingerprint: existing
        ? computeRecordFingerprint(existing)
        : undefined,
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

async function applyStudyPlanRecord(
  ctx: ApplyDomainContext
): Promise<ApplyRemoteSyncRecordResult | null> {
  const { recordId, updatedAt, deleted, value, tombstones, compKey } = ctx;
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
      : ctx.makeLocalDeletedWrap<StudyDeadlineItem>();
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
      : ctx.makeLocalDeletedWrap<DailyTodoItem>();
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

  return null;
}

async function applyCoachJournalRecord(
  ctx: ApplyDomainContext
): Promise<ApplyRemoteSyncRecordResult> {
  const {
    recordId,
    updatedAt,
    deleted,
    value,
    tombstones,
    preferRemoteIfFreshLocal,
    useDexie,
    compKey
  } = ctx;
  const dbKey = `${COACH_JOURNAL_KEY_PREFIX}${recordId}`;
  const lsJournals =
    readLsJson<Record<string, CoachJournalRecord>>(COACH_LS_JOURNALS_KEY) ?? {};
  const existingRow = useDexie
    ? await db.pluginData.get([COACH_PLUGIN_ID, dbKey])
    : undefined;
  const existing =
    (existingRow?.value as CoachJournalRecord | undefined) ??
    lsJournals[recordId] ??
    null;
  const remoteJournal =
    !deleted && value && typeof value === 'object'
      ? (value as CoachJournalRecord)
      : null;

  // 首次加入已有 Vault：若本机当日 Journal 仍是主页自动生成的空白默认态，直接采纳远端防止反冲
  const localWrap =
    preferRemoteIfFreshLocal &&
    remoteJournal &&
    isFreshDefaultCoachJournal(existing)
      ? null
      : existing
        ? { value: existing, updatedAt: existing.updatedAt, deleted: false }
        : ctx.makeLocalDeletedWrap<CoachJournalRecord>();

  const outcome = mergeCoachJournalRecord(localWrap, {
    value: remoteJournal,
    updatedAt,
    deleted: deleted || !remoteJournal
  });

  if (outcome.winner === 'local') {
    return {
      changedLocal: false,
      needsPushBack: outcome.needsPushBack,
      resultingFingerprint: existing
        ? computeRecordFingerprint(existing)
        : undefined,
      resultingUpdatedAt: outcome.updatedAt,
      resultingDeleted: outcome.deleted
    };
  }

  if (outcome.deleted || !outcome.value) {
    if (useDexie) await db.pluginData.delete([COACH_PLUGIN_ID, dbKey]);
    delete lsJournals[recordId];
    writeLsJson(COACH_LS_JOURNALS_KEY, lsJournals);
    tombstones[compKey] = outcome.updatedAt;
    return {
      changedLocal: Boolean(existing),
      needsPushBack: outcome.needsPushBack,
      resultingUpdatedAt: outcome.updatedAt,
      resultingDeleted: true
    };
  }

  delete tombstones[compKey];
  lsJournals[recordId] = outcome.value;
  const sortedDates = Object.keys(lsJournals).sort();
  if (sortedDates.length > 21) {
    for (const oldDate of sortedDates.slice(0, sortedDates.length - 21)) {
      delete lsJournals[oldDate];
    }
  }
  writeLsJson(COACH_LS_JOURNALS_KEY, lsJournals);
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

async function applyMistakeMetaRecord(
  ctx: ApplyDomainContext
): Promise<ApplyRemoteSyncRecordResult> {
  const { recordId, updatedAt, deleted, value, tombstones, useDexie, compKey } =
    ctx;
  const existingRow = useDexie
    ? await db.pluginData.get([COACH_PLUGIN_ID, COACH_MISTAKE_META_KEY])
    : undefined;
  const lsMap =
    readLsJson<Record<string, MistakeCoachMeta>>(COACH_LS_MISTAKE_META_KEY) ??
    {};
  const map: Record<string, MistakeCoachMeta> =
    existingRow?.value &&
    typeof existingRow.value === 'object' &&
    !Array.isArray(existingRow.value)
      ? { ...(existingRow.value as Record<string, MistakeCoachMeta>) }
      : { ...lsMap };
  const existing = map[recordId] ?? null;
  const localWrap = existing
    ? { value: existing, updatedAt: existing.updatedAt, deleted: false }
    : ctx.makeLocalDeletedWrap<MistakeCoachMeta>();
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
      resultingFingerprint: existing
        ? computeRecordFingerprint(existing)
        : undefined,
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

  writeLsJson(COACH_LS_MISTAKE_META_KEY, map);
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

async function applyCoachStateRecord(
  ctx: ApplyDomainContext
): Promise<ApplyRemoteSyncRecordResult> {
  const {
    recordId,
    updatedAt,
    deleted,
    value,
    tombstones,
    preferRemoteIfFreshLocal,
    useDexie,
    compKey
  } = ctx;
  const lsMirrorKey = COACH_LS_MIRROR_BY_STATE_KEY[recordId];
  const existingRow = useDexie
    ? await db.pluginData.get([COACH_PLUGIN_ID, recordId])
    : undefined;
  const existingVal =
    existingRow?.value !== undefined
      ? existingRow.value
      : lsMirrorKey
        ? readLsJson<unknown>(lsMirrorKey)
        : null;
  const existingUpdatedAt =
    existingRow?.updatedAt ??
    (existingVal &&
    typeof existingVal === 'object' &&
    typeof (existingVal as Record<string, unknown>).updatedAt === 'string'
      ? ((existingVal as Record<string, unknown>).updatedAt as string)
      : '');

  const isFreshDefaultLocalState = (): boolean => {
    if (existingVal === null || existingVal === undefined) return true;
    if (recordId === 'state_v1') {
      return isFreshDefaultCoachState(existingVal as CoachState);
    }
    if (recordId === 'exam_locks_v1' || recordId === 'weakness_v1') {
      return Array.isArray(existingVal) && existingVal.length === 0;
    }
    if (recordId === 'week_plan_v1' && typeof existingVal === 'object') {
      const wp = existingVal as Record<string, unknown>;
      return (
        !String(wp.bottleneck ?? '').trim() &&
        (!Array.isArray(wp.cuts) || wp.cuts.length === 0) &&
        (!Array.isArray(wp.history) || wp.history.length === 0)
      );
    }
    if (recordId === 'schedule_v1') {
      return true;
    }
    return false;
  };

  const localWrap =
    preferRemoteIfFreshLocal && !deleted && isFreshDefaultLocalState()
      ? null
      : existingVal !== null && existingVal !== undefined
        ? { value: existingVal, updatedAt: existingUpdatedAt, deleted: false }
        : ctx.makeLocalDeletedWrap<unknown>();
  const outcome = mergeLwwRecord(localWrap, { value, updatedAt, deleted });

  if (outcome.winner === 'local') {
    return {
      changedLocal: false,
      needsPushBack: outcome.needsPushBack,
      resultingFingerprint:
        existingVal !== null && existingVal !== undefined
          ? computeRecordFingerprint(existingVal)
          : undefined,
      resultingUpdatedAt: outcome.updatedAt,
      resultingDeleted: outcome.deleted
    };
  }

  if (outcome.deleted) {
    if (useDexie) await db.pluginData.delete([COACH_PLUGIN_ID, recordId]);
    if (lsMirrorKey && typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(lsMirrorKey);
      } catch {
        // ignore
      }
    }
    tombstones[compKey] = outcome.updatedAt;
    return {
      changedLocal: existingVal !== null && existingVal !== undefined,
      needsPushBack: outcome.needsPushBack,
      resultingUpdatedAt: outcome.updatedAt,
      resultingDeleted: true
    };
  }

  delete tombstones[compKey];
  // 同步刷新 localStorage 镜像，确保 exam_locks_v1 等同步读取路径（如 retriever.ts）即时生效
  if (lsMirrorKey) {
    writeLsJson(lsMirrorKey, outcome.value);
  }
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

async function applyCoachThreadRecord(
  ctx: ApplyDomainContext
): Promise<ApplyRemoteSyncRecordResult | null> {
  const {
    recordId,
    updatedAt,
    deleted,
    value,
    tombstones,
    preferRemoteIfFreshLocal,
    useDexie,
    compKey
  } = ctx;

  if (recordId.startsWith('week:')) {
    const weekCode = recordId.slice('week:'.length);
    const dbKey = `${COACH_WEEK_THREAD_PREFIX}${weekCode}`;
    const lsMap =
      readLsJson<Record<string, PersonalAgentMessage[]>>(
        COACH_LS_WEEK_THREAD_MSGS_KEY
      ) ?? {};
    const existingRow = useDexie
      ? await db.pluginData.get([COACH_PLUGIN_ID, dbKey])
      : undefined;
    const existingMsgs = Array.isArray(existingRow?.value)
      ? (existingRow.value as PersonalAgentMessage[])
      : lsMap[weekCode] ?? null;
    const existingUpdatedAt =
      existingRow?.updatedAt ??
      existingMsgs?.[existingMsgs.length - 1]?.createdAt ??
      '';
    const remoteObj =
      !deleted && value && typeof value === 'object'
        ? (value as { weekCode?: string; messages?: PersonalAgentMessage[] })
        : null;
    const remoteMsgs = Array.isArray(remoteObj?.messages)
      ? remoteObj.messages
      : null;

    const localWrap =
      preferRemoteIfFreshLocal && (!existingMsgs || existingMsgs.length === 0)
        ? null
        : existingMsgs
          ? { value: existingMsgs, updatedAt: existingUpdatedAt, deleted: false }
          : ctx.makeLocalDeletedWrap<PersonalAgentMessage[]>();

    const outcome = mergePersonalAgentMessagesRecord(localWrap, {
      value: remoteMsgs,
      updatedAt,
      deleted: deleted || !remoteMsgs
    });

    if (outcome.winner === 'local') {
      return {
        changedLocal: false,
        needsPushBack: outcome.needsPushBack,
        resultingFingerprint: existingMsgs
          ? computeRecordFingerprint({ weekCode, messages: existingMsgs })
          : undefined,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: outcome.deleted
      };
    }

    if (outcome.deleted || !outcome.value) {
      if (useDexie) await db.pluginData.delete([COACH_PLUGIN_ID, dbKey]);
      delete lsMap[weekCode];
      writeLsJson(COACH_LS_WEEK_THREAD_MSGS_KEY, lsMap);
      tombstones[compKey] = outcome.updatedAt;
      return {
        changedLocal: Boolean(existingMsgs && existingMsgs.length > 0),
        needsPushBack: outcome.needsPushBack,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: true
      };
    }

    delete tombstones[compKey];
    lsMap[weekCode] = outcome.value;
    writeLsJson(COACH_LS_WEEK_THREAD_MSGS_KEY, lsMap);
    if (useDexie) {
      await db.pluginData.put({
        pluginId: COACH_PLUGIN_ID,
        key: dbKey,
        value: outcome.value,
        updatedAt: outcome.updatedAt
      });
    }
    return {
      changedLocal: true,
      needsPushBack: outcome.needsPushBack,
      resultingFingerprint: computeRecordFingerprint({
        weekCode,
        messages: outcome.value
      }),
      resultingUpdatedAt: outcome.updatedAt,
      resultingDeleted: false
    };
  }

  if (recordId === 'week_meta') {
    const existingRow = useDexie
      ? await db.pluginData.get([COACH_PLUGIN_ID, COACH_WEEK_THREAD_META_KEY])
      : undefined;
    const existingVal =
      (existingRow?.value as CoachWeeklyThreadMeta | undefined) ??
      readLsJson<CoachWeeklyThreadMeta>(COACH_LS_WEEK_THREAD_META_KEY);
    const localWrap =
      preferRemoteIfFreshLocal &&
      (!existingVal ||
        (existingVal.messageCount === 0 && !existingVal.contextSummary))
        ? null
        : existingVal
          ? {
              value: existingVal,
              updatedAt: existingRow?.updatedAt || existingVal.updatedAt,
              deleted: false
            }
          : ctx.makeLocalDeletedWrap<CoachWeeklyThreadMeta>();
    const remoteMeta =
      !deleted && value && typeof value === 'object'
        ? (value as CoachWeeklyThreadMeta)
        : null;
    const outcome = mergeLwwRecord(localWrap, {
      value: remoteMeta,
      updatedAt,
      deleted: deleted || !remoteMeta
    });

    const preserveSummaryOnSameWeek = (
      winner: CoachWeeklyThreadMeta,
      other?: CoachWeeklyThreadMeta | null
    ): CoachWeeklyThreadMeta => {
      if (
        !other ||
        other.weekCode !== winner.weekCode ||
        winner.contextSummary?.trim() ||
        !other.contextSummary?.trim()
      ) {
        return winner;
      }
      return {
        ...winner,
        contextSummary: other.contextSummary.trim(),
        summarizedCount: Math.max(
          winner.summarizedCount ?? 0,
          other.summarizedCount ?? 0
        )
      };
    };

    if (outcome.winner === 'local') {
      const mergedLocal = existingVal
        ? preserveSummaryOnSameWeek(existingVal, remoteMeta)
        : null;
      const summaryPatched =
        Boolean(mergedLocal) &&
        mergedLocal?.contextSummary !== existingVal?.contextSummary;
      if (summaryPatched && mergedLocal) {
        writeLsJson(COACH_LS_WEEK_THREAD_META_KEY, mergedLocal);
        if (useDexie) {
          await db.pluginData.put({
            pluginId: COACH_PLUGIN_ID,
            key: COACH_WEEK_THREAD_META_KEY,
            value: mergedLocal,
            updatedAt: outcome.updatedAt
          });
        }
      }
      return {
        changedLocal: summaryPatched,
        needsPushBack: outcome.needsPushBack || summaryPatched,
        resultingFingerprint: mergedLocal
          ? computeRecordFingerprint(mergedLocal)
          : undefined,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: outcome.deleted
      };
    }
    if (outcome.deleted || !outcome.value) {
      tombstones[compKey] = outcome.updatedAt;
      return {
        changedLocal: Boolean(existingVal),
        needsPushBack: outcome.needsPushBack,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: true
      };
    }
    const mergedRemote = preserveSummaryOnSameWeek(outcome.value, existingVal);
    delete tombstones[compKey];
    writeLsJson(COACH_LS_WEEK_THREAD_META_KEY, mergedRemote);
    if (useDexie) {
      await db.pluginData.put({
        pluginId: COACH_PLUGIN_ID,
        key: COACH_WEEK_THREAD_META_KEY,
        value: mergedRemote,
        updatedAt: outcome.updatedAt
      });
    }
    return {
      changedLocal: true,
      needsPushBack:
        outcome.needsPushBack ||
        mergedRemote.contextSummary !== outcome.value.contextSummary,
      resultingFingerprint: computeRecordFingerprint(mergedRemote),
      resultingUpdatedAt: outcome.updatedAt,
      resultingDeleted: false
    };
  }

  if (recordId === 'archived_weeks') {
    type ArchivedEntry = {
      meta: CoachWeeklyThreadMeta;
      messages: PersonalAgentMessage[];
    };
    const existingRow = useDexie
      ? await db.pluginData.get([COACH_PLUGIN_ID, COACH_ARCHIVED_THREADS_KEY])
      : undefined;
    const existingList: ArchivedEntry[] = Array.isArray(existingRow?.value)
      ? (existingRow.value as ArchivedEntry[])
      : readLsJson<ArchivedEntry[]>(COACH_LS_ARCHIVED_THREADS_KEY) ?? [];
    const remoteList: ArchivedEntry[] =
      !deleted && Array.isArray(value) ? (value as ArchivedEntry[]) : [];

    const byWeek = new Map<string, ArchivedEntry>();
    for (const item of remoteList) {
      if (item?.meta?.weekCode) byWeek.set(item.meta.weekCode, item);
    }
    let localContributed = false;
    for (const item of existingList) {
      if (!item?.meta?.weekCode) continue;
      const remoteItem = byWeek.get(item.meta.weekCode);
      if (!remoteItem) {
        byWeek.set(item.meta.weekCode, item);
        localContributed = true;
      } else if (
        item.messages.length > remoteItem.messages.length ||
        item.meta.updatedAt > remoteItem.meta.updatedAt
      ) {
        const mergedMsgs = mergePersonalAgentMessagesRecord(
          { value: item.messages, updatedAt: item.meta.updatedAt, deleted: false },
          {
            value: remoteItem.messages,
            updatedAt: remoteItem.meta.updatedAt,
            deleted: false
          }
        );
        byWeek.set(item.meta.weekCode, {
          meta:
            item.meta.updatedAt >= remoteItem.meta.updatedAt
              ? item.meta
              : remoteItem.meta,
          messages: mergedMsgs.value ?? item.messages
        });
        localContributed = true;
      }
    }

    const mergedList = Array.from(byWeek.values())
      .sort((a, b) =>
        (b.meta.archivedAt || b.meta.updatedAt).localeCompare(
          a.meta.archivedAt || a.meta.updatedAt
        )
      )
      .slice(0, 12);

    writeLsJson(COACH_LS_ARCHIVED_THREADS_KEY, mergedList);
    if (useDexie) {
      await db.pluginData.put({
        pluginId: COACH_PLUGIN_ID,
        key: COACH_ARCHIVED_THREADS_KEY,
        value: mergedList,
        updatedAt
      });
    }
    return {
      changedLocal: true,
      needsPushBack: localContributed,
      resultingFingerprint: computeRecordFingerprint(mergedList),
      resultingUpdatedAt: updatedAt,
      resultingDeleted: false
    };
  }

  if (recordId === 'general_thread') {
    const [existingMsgs, existingMeta] = await Promise.all([
      loadPersonalAgentThread(),
      loadPersonalAgentMeta()
    ]);
    const existingUpdatedAt =
      [
        existingMsgs[existingMsgs.length - 1]?.createdAt || '',
        existingMeta.clearedAt || '',
        existingMeta.updatedAt || ''
      ]
        .filter(Boolean)
        .sort()
        .pop() || '';
    const remoteObj =
      !deleted && value && typeof value === 'object'
        ? (value as {
            messages?: PersonalAgentMessage[];
            clearedAt?: string;
          })
        : null;
    const remoteMsgs = Array.isArray(remoteObj?.messages)
      ? remoteObj.messages
      : null;
    const remoteClearedAt =
      typeof remoteObj?.clearedAt === 'string' && remoteObj.clearedAt.trim()
        ? remoteObj.clearedAt.trim()
        : undefined;
    const localClearedAt = existingMeta.clearedAt;
    const effectiveClearedAt =
      [localClearedAt || '', remoteClearedAt || ''].filter(Boolean).sort().pop() ||
      undefined;

    const localWrap =
      preferRemoteIfFreshLocal && existingMsgs.length === 0 && !localClearedAt
        ? null
        : existingMsgs.length > 0 || Boolean(localClearedAt)
          ? { value: existingMsgs, updatedAt: existingUpdatedAt, deleted: false }
          : ctx.makeLocalDeletedWrap<PersonalAgentMessage[]>();

    const outcome = mergePersonalAgentMessagesRecord(localWrap, {
      value: remoteMsgs,
      updatedAt,
      deleted: deleted || !remoteMsgs
    });

    const filterCleared = (list: PersonalAgentMessage[]): PersonalAgentMessage[] => {
      if (!effectiveClearedAt) return list;
      const cutoffMs = Date.parse(effectiveClearedAt);
      if (!Number.isFinite(cutoffMs)) return list;
      return list.filter((m) => {
        const ts = Date.parse(m.createdAt || '');
        return !Number.isFinite(ts) || ts > cutoffMs;
      });
    };

    const mergedMsgs = filterCleared(
      outcome.deleted || !outcome.value ? [] : outcome.value
    ).slice(-60);

    const effectivePayload = {
      messages: mergedMsgs,
      ...(effectiveClearedAt ? { clearedAt: effectiveClearedAt } : {})
    };
    const prevPayload = {
      messages: existingMsgs,
      ...(localClearedAt ? { clearedAt: localClearedAt } : {})
    };
    const changedLocal =
      computeRecordFingerprint(effectivePayload) !==
      computeRecordFingerprint(prevPayload);

    if (changedLocal) {
      delete tombstones[compKey];
      writeLsJson(PERSONAL_AGENT_THREAD_FALLBACK_STORAGE_KEY, {
        messages: mergedMsgs,
        updatedAt: outcome.updatedAt
      });
      if (useDexie) {
        await db.pluginData.put({
          pluginId: PERSONAL_AGENT_PLUGIN_ID,
          key: PERSONAL_AGENT_THREAD_KEY,
          value: mergedMsgs,
          updatedAt: outcome.updatedAt
        });
      }
      if (effectiveClearedAt && effectiveClearedAt !== localClearedAt) {
        const nextMeta: PersonalAgentThreadMeta = {
          ...existingMeta,
          clearedAt: effectiveClearedAt,
          updatedAt: outcome.updatedAt
        };
        writeLsJson(PERSONAL_AGENT_META_FALLBACK_STORAGE_KEY, nextMeta);
        if (useDexie) {
          await db.pluginData.put({
            pluginId: PERSONAL_AGENT_PLUGIN_ID,
            key: PERSONAL_AGENT_META_KEY,
            value: nextMeta,
            updatedAt: outcome.updatedAt
          });
        }
      }
    }

    const remoteFingerprint = remoteObj
      ? computeRecordFingerprint({
          messages: remoteMsgs ?? [],
          ...(remoteClearedAt ? { clearedAt: remoteClearedAt } : {})
        })
      : '';
    const mergedFingerprint = computeRecordFingerprint(effectivePayload);

    return {
      changedLocal,
      needsPushBack:
        outcome.needsPushBack ||
        (Boolean(mergedFingerprint) && mergedFingerprint !== remoteFingerprint),
      resultingFingerprint: mergedFingerprint,
      resultingUpdatedAt: outcome.updatedAt,
      resultingDeleted: false
    };
  }

  if (recordId === 'general_meta') {
    const existingMeta = await loadPersonalAgentMeta();
    const isFreshMeta =
      !existingMeta.contextSummary &&
      !existingMeta.clearedAt &&
      !existingMeta.lastBriefingDate;
    const localWrap =
      preferRemoteIfFreshLocal && isFreshMeta
        ? null
        : !isFreshMeta
          ? { value: existingMeta, updatedAt: existingMeta.updatedAt, deleted: false }
          : ctx.makeLocalDeletedWrap<PersonalAgentThreadMeta>();
    const remoteMeta =
      !deleted && value && typeof value === 'object'
        ? (value as PersonalAgentThreadMeta)
        : null;
    const outcome = mergeLwwRecord(localWrap, {
      value: remoteMeta,
      updatedAt,
      deleted: deleted || !remoteMeta
    });

    if (outcome.deleted || !outcome.value) {
      return {
        changedLocal: false,
        needsPushBack: outcome.needsPushBack,
        resultingUpdatedAt: outcome.updatedAt,
        resultingDeleted: false
      };
    }

    const maxClearedAt =
      [existingMeta.clearedAt || '', remoteMeta?.clearedAt || '']
        .filter(Boolean)
        .sort()
        .pop() || undefined;
    const mergedMeta: PersonalAgentThreadMeta = {
      ...outcome.value,
      ...(maxClearedAt ? { clearedAt: maxClearedAt } : {})
    };
    const changedLocal =
      computeRecordFingerprint(mergedMeta) !==
      computeRecordFingerprint(existingMeta);

    if (changedLocal) {
      delete tombstones[compKey];
      writeLsJson(PERSONAL_AGENT_META_FALLBACK_STORAGE_KEY, mergedMeta);
      if (useDexie) {
        await db.pluginData.put({
          pluginId: PERSONAL_AGENT_PLUGIN_ID,
          key: PERSONAL_AGENT_META_KEY,
          value: mergedMeta,
          updatedAt: mergedMeta.updatedAt || updatedAt
        });
      }
      if (maxClearedAt && maxClearedAt !== existingMeta.clearedAt) {
        const cutoffMs = Date.parse(maxClearedAt);
        if (Number.isFinite(cutoffMs)) {
          const curMsgs = await loadPersonalAgentThread();
          const pruned = curMsgs.filter((m) => {
            const ts = Date.parse(m.createdAt || '');
            return !Number.isFinite(ts) || ts > cutoffMs;
          });
          if (pruned.length !== curMsgs.length) {
            writeLsJson(PERSONAL_AGENT_THREAD_FALLBACK_STORAGE_KEY, {
              messages: pruned,
              updatedAt: maxClearedAt
            });
            if (useDexie) {
              await db.pluginData.put({
                pluginId: PERSONAL_AGENT_PLUGIN_ID,
                key: PERSONAL_AGENT_THREAD_KEY,
                value: pruned,
                updatedAt: maxClearedAt
              });
            }
          }
        }
      }
    }

    return {
      changedLocal,
      needsPushBack:
        outcome.needsPushBack ||
        (Boolean(maxClearedAt) && maxClearedAt !== remoteMeta?.clearedAt),
      resultingFingerprint: computeRecordFingerprint(mergedMeta),
      resultingUpdatedAt: mergedMeta.updatedAt || updatedAt,
      resultingDeleted: false
    };
  }

  return null;
}

async function applyMemoryRecord(
  ctx: ApplyDomainContext
): Promise<ApplyRemoteSyncRecordResult> {
  const { recordId, updatedAt, deleted, value, tombstones, compKey } = ctx;
  const existing = (await db.memories.get(recordId)) ?? null;
  const localWrap = existing
    ? { value: existing, updatedAt: existing.updatedAt, deleted: false }
    : ctx.makeLocalDeletedWrap<MemoryRecord>();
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
      resultingFingerprint: existing
        ? computeRecordFingerprint(existing)
        : undefined,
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

async function applyRagDocRecord(
  ctx: ApplyDomainContext
): Promise<ApplyRemoteSyncRecordResult> {
  const { recordId, updatedAt, deleted, value, tombstones, compKey } = ctx;
  const existing = (await db.ragDocs.get(recordId)) ?? null;
  const localWrap = existing
    ? { value: existing, updatedAt: existing.updatedAt, deleted: false }
    : ctx.makeLocalDeletedWrap<RagDocRecord>();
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
      resultingFingerprint: existing
        ? computeRecordFingerprint(existing)
        : undefined,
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

async function applyPluginRecord(
  ctx: ApplyDomainContext
): Promise<ApplyRemoteSyncRecordResult> {
  const { recordId, updatedAt, deleted, value, tombstones, compKey } = ctx;
  const existing = (await db.declarativePlugins.get(recordId)) ?? null;
  const localWrap = existing
    ? { value: existing, updatedAt: existing.updatedAt, deleted: false }
    : ctx.makeLocalDeletedWrap<DeclarativePluginRecord>();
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
      resultingFingerprint: existing
        ? computeRecordFingerprint(existing)
        : undefined,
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

async function applyStudyGuideRecord(
  ctx: ApplyDomainContext
): Promise<ApplyRemoteSyncRecordResult> {
  const { recordId, updatedAt, deleted, value, tombstones, useDexie, compKey } =
    ctx;
  const currentGuides = await listSavedStudyGuides();
  const existing = currentGuides.find((g) => g.id === recordId) ?? null;
  const localWrap = existing
    ? { value: existing, updatedAt: existing.generatedAt, deleted: false }
    : ctx.makeLocalDeletedWrap<SavedStudyGuideRecord>();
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
      resultingFingerprint: existing
        ? computeRecordFingerprint(existing)
        : undefined,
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

function applyProfileRecord(
  ctx: ApplyDomainContext
): ApplyRemoteSyncRecordResult | null {
  const { recordId, updatedAt, value } = ctx;
  if (!value || typeof value !== 'object') return null;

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
        baseUrl:
          remoteSettings.modelConfig?.baseUrl ??
          currentSettings.modelConfig.baseUrl,
        model:
          remoteSettings.modelConfig?.model ?? currentSettings.modelConfig.model,
        demoMode: false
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

  if (recordId === 'tutor_mode') {
    const rawMode = (value as { mode?: unknown })?.mode;
    const cleanMode = sanitizeTutorGuidanceMode(rawMode);
    saveTutorGuidanceMode(cleanMode);
    return {
      changedLocal: true,
      needsPushBack: false,
      resultingFingerprint: computeRecordFingerprint({ mode: cleanMode }),
      resultingUpdatedAt: updatedAt,
      resultingDeleted: false
    };
  }

  return null;
}

/**
 * 将单条解密后的远端记录通过分域 mergeEngine 无冲突合并并写回本地 Dexie + localStorage 镜像
 */
export async function applyRemoteSyncRecord(
  params: ApplyRemoteSyncRecordParams
): Promise<ApplyRemoteSyncRecordResult> {
  const {
    domain,
    recordId,
    updatedAt,
    deleted,
    value,
    tombstones,
    preferRemoteIfFreshLocal = false
  } = params;

  // 忽略历史旧设备推来的精确内置预置/演示 ID，防止旧端把已淘汰的预置项重新拉回
  if (isLegacyDemoRecord(domain, recordId)) {
    return {
      changedLocal: false,
      needsPushBack: false,
      resultingUpdatedAt: updatedAt,
      resultingDeleted: true
    };
  }

  const ready = await ensureDexieReady();
  const useDexie = ready.ok && !ready.fallbackToLocalStorage;
  const compKey = syncCompositeKey(domain, recordId);
  const localDeletedAt = tombstones[compKey];

  const ctx: ApplyDomainContext = {
    recordId,
    updatedAt,
    deleted,
    value,
    tombstones,
    preferRemoteIfFreshLocal,
    useDexie,
    compKey,
    makeLocalDeletedWrap: <T>() =>
      localDeletedAt
        ? { value: null as T | null, updatedAt: localDeletedAt, deleted: true }
        : null
  };

  if (domain === 'session') return applySessionRecord(ctx);
  if (domain === 'mistake') return applyMistakeRecord(ctx);
  if (domain === 'flashcard') return applyFlashcardRecord(ctx);
  if (domain === 'study_plan') {
    const res = await applyStudyPlanRecord(ctx);
    if (res) return res;
  }
  if (domain === 'coach_journal') return applyCoachJournalRecord(ctx);
  if (domain === 'mistake_meta') return applyMistakeMetaRecord(ctx);
  if (domain === 'coach_state' && COACH_STATE_KEYS.has(recordId)) {
    return applyCoachStateRecord(ctx);
  }
  if (domain === 'coach_thread') {
    const res = await applyCoachThreadRecord(ctx);
    if (res) return res;
  }
  if (domain === 'memory' && useDexie) return applyMemoryRecord(ctx);
  if (domain === 'rag_doc' && useDexie) return applyRagDocRecord(ctx);
  if (domain === 'plugin' && useDexie) return applyPluginRecord(ctx);
  if (domain === 'study_guide') return applyStudyGuideRecord(ctx);
  if (domain === 'profile' && !deleted) {
    const res = applyProfileRecord(ctx);
    if (res) return res;
  }

  return {
    changedLocal: false,
    needsPushBack: false,
    resultingUpdatedAt: updatedAt,
    resultingDeleted: deleted
  };
}
