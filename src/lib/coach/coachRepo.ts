/**
 * 每日学习教练本地持久化仓储与双轨线程管理器（v3-personal）
 * - 全部落入 Dexie pluginData['builtin-coach'] + localStorage 同步镜像（零改 SCHEMA_VERSION = 1）
 * - 每次写操作按细粒度 (domain, recordId) 自动写入 syncRepo 脏队列（coach_journal/YYYY-MM-DD、mistake_meta/<id> 等）
 * - 管理「本周教练 Wxx」周级线程与周日审计自动封存滚周
 */

import type {
  CoachDiagnosticActual,
  CoachErrorCategory,
  CoachExamLockEntry,
  CoachJournalRecord,
  CoachScheduleConfig,
  CoachState,
  CoachWeaknessEntry,
  CoachWeeklyThreadMeta,
  CoachWeekPlan,
  MistakeCoachMeta
} from '../../types/coach';
import type {
  PersonalAgentCoachSummary,
  PersonalAgentMessage
} from '../../types/personalAgent';
import { db } from '../db/database';
import { ensureDexieReady } from '../db/migration';
import {
  addDaysToDateKey,
  computeDaysUntilDeadline,
  getLocalDateKey
} from '../db/studyPlanRepo';
import {
  COACH_JOURNAL_KEY_PREFIX,
  COACH_MISTAKE_META_KEY,
  COACH_PLUGIN_ID,
  enqueueSyncDirty
} from '../sync/syncRepo';
import {
  buildOrRefreshJournal,
  getCoachWeekday,
  selectDueReviewMistakes
} from './boxScheduler';
import {
  computeWeeklyAuditSummary,
  findNextAvailableReviewDate
} from './coachAuditEngine';
import { COACH_EXAM_LOCKS_FALLBACK_KEY } from './examLockGuard';

export const COACH_STATE_KEY = 'state_v1';
export const COACH_SCHEDULE_KEY = 'schedule_v1';
export const COACH_WEEK_PLAN_KEY = 'week_plan_v1';
export const COACH_WEAKNESS_KEY = 'weakness_v1';
export const COACH_EXAM_LOCKS_KEY = 'exam_locks_v1';
export const COACH_WEEK_THREAD_META_KEY = 'week_thread_meta_v1';
export const COACH_WEEK_THREAD_PREFIX = 'week_thread:';
export const COACH_ARCHIVED_THREADS_KEY = 'archived_week_threads_v1';

const LS_PREFIX = 'socraticcalc_coach_';
const LS_STATE_KEY = `${LS_PREFIX}state_v1`;
const LS_SCHEDULE_KEY = `${LS_PREFIX}schedule_v1`;
const LS_WEEK_PLAN_KEY = `${LS_PREFIX}week_plan_v1`;
const LS_WEAKNESS_KEY = `${LS_PREFIX}weakness_v1`;
const LS_MISTAKE_META_KEY = `${LS_PREFIX}mistake_meta_v1`;
const LS_JOURNALS_KEY = `${LS_PREFIX}journals_v1`;
const LS_WEEK_THREAD_META_KEY = `${LS_PREFIX}week_thread_meta_v1`;
const LS_WEEK_THREAD_MSGS_KEY = `${LS_PREFIX}week_thread_msgs_v1`;
const LS_ARCHIVED_THREADS_KEY = `${LS_PREFIX}archived_week_threads_v1`;

export interface ArchivedCoachWeekThread {
  meta: CoachWeeklyThreadMeta;
  messages: PersonalAgentMessage[];
}

function readLs<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeLs(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 忽略局部存储异常
  }
}

/** 根据日期计算所属周（周一～周日）与 ISO 周次编码 Wxx */
export function getCoachWeekBounds(dateKey = getLocalDateKey()): {
  weekCode: string;
  startDate: string;
  endDate: string;
} {
  const wd = getCoachWeekday(dateKey);
  const startDate = addDaysToDateKey(dateKey, -wd);
  const endDate = addDaysToDateKey(startDate, 6);

  // ISO-8601 周数计算（以该周周四所在年份为准）
  const thu = addDaysToDateKey(startDate, 3);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(thu);
  let weekNum = 1;
  if (m) {
    const thuUtc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const jan1Utc = Date.UTC(Number(m[1]), 0, 1);
    const dayOfYear = Math.floor((thuUtc - jan1Utc) / (24 * 60 * 60 * 1000)) + 1;
    weekNum = Math.ceil(dayOfYear / 7);
  }
  return {
    weekCode: `W${String(weekNum).padStart(2, '0')}`,
    startDate,
    endDate
  };
}

export function createDefaultCoachState(
  nowIso = new Date().toISOString()
): CoachState {
  return {
    goals: [
      {
        id: 'G1',
        label: '核心课学分加权成绩进入目标前列',
        criterion: '期末成绩单排名'
      }
    ],
    tier: {
      current: 'B',
      probe: null,
      frozenUntil: null,
      weeksAtTier: 1
    },
    timeFactor: 1.0,
    streak: { days: 0, lastDay: null, missedDates: [] },
    buffer: { usedThisWeek: false, unusedStreak: 0 },
    lastWeekSolvedNew: null,
    courses: {
      calculus: {
        subjectId: 'calculus',
        name: '高数',
        textbook: '高等数学',
        ch: '§1.1',
        cursor: 0,
        status: 'learning',
        backlog: false,
        updatedAt: nowIso
      },
      linalg: {
        subjectId: 'linalg',
        name: '线代',
        textbook: '线性代数',
        ch: '第1章',
        cursor: 0,
        status: 'learning',
        backlog: false,
        updatedAt: nowIso
      }
    },
    exams: [],
    updatedAt: nowIso
  };
}

export function createDefaultCoachSchedule(
  nowIso = new Date().toISOString()
): CoachScheduleConfig {
  return {
    weeklySlots: {
      0: [
        { start: '19:00', end: '19:45', kind: 'advance', subjectId: 'calculus' },
        { start: '19:55', end: '20:40', kind: 'review' }
      ],
      1: [
        { start: '19:00', end: '19:45', kind: 'advance', subjectId: 'linalg' },
        { start: '19:55', end: '20:40', kind: 'review' }
      ],
      2: [
        { start: '19:00', end: '19:45', kind: 'advance', subjectId: 'calculus' },
        { start: '19:55', end: '20:40', kind: 'review' }
      ],
      3: [
        { start: '19:00', end: '19:45', kind: 'advance', subjectId: 'linalg' },
        { start: '19:55', end: '20:40', kind: 'review' }
      ],
      4: [
        { start: '19:00', end: '19:45', kind: 'advance', subjectId: 'calculus' },
        { start: '19:55', end: '20:40', kind: 'review' }
      ],
      5: [
        { start: '09:00', end: '09:45', kind: 'advance', subjectId: 'calculus' },
        { start: '09:55', end: '10:40', kind: 'advance', subjectId: 'linalg' }
      ],
      6: [{ start: '14:00', end: '14:45', kind: 'review' }]
    },
    elasticSlots: {
      3: [{ start: '14:00', end: '14:45' }],
      4: [{ start: '14:00', end: '14:45' }]
    },
    dateOverrides: {},
    examWindows: [],
    dailyReviewLimit: 2,
    reviewPerBoxLimit: 6,
    dailyReportTime: '21:30',
    weeklyAuditWeekday: 6,
    weeklyAuditTime: '21:00',
    updatedAt: nowIso
  };
}

export function createDefaultCoachWeekPlan(
  todayKey = getLocalDateKey(),
  nowIso = new Date().toISOString()
): CoachWeekPlan {
  const bounds = getCoachWeekBounds(todayKey);
  return {
    weekCode: bounds.weekCode,
    startDate: bounds.startDate,
    endDate: bounds.endDate,
    bottleneck: '',
    cuts: [],
    notDoing: [],
    history: [],
    updatedAt: nowIso
  };
}

async function readCoachRecord<T>(
  key: string,
  lsKey: string,
  fallbackFactory: () => T
): Promise<T> {
  const lsVal = readLs<T>(lsKey);
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    return lsVal ?? fallbackFactory();
  }
  try {
    const rec = await db.pluginData.get([COACH_PLUGIN_ID, key]);
    if (rec && rec.value !== undefined) {
      return rec.value as T;
    }
    return lsVal ?? fallbackFactory();
  } catch {
    return lsVal ?? fallbackFactory();
  }
}

async function writeCoachRecord<T>(
  key: string,
  lsKey: string,
  value: T,
  updatedAt: string
): Promise<void> {
  writeLs(lsKey, value);
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) return;
  try {
    await db.pluginData.put({
      pluginId: COACH_PLUGIN_ID,
      key,
      value,
      updatedAt
    });
  } catch {
    // 依赖 localStorage 镜像保底
  }
}

// ---------------- 1. 教练状态 / 排程 / 周计划 / 弱点 / 禁读锁 ----------------

export async function loadCoachState(): Promise<CoachState> {
  return readCoachRecord(COACH_STATE_KEY, LS_STATE_KEY, createDefaultCoachState);
}

export async function saveCoachState(state: CoachState): Promise<CoachState> {
  const next: CoachState = { ...state, updatedAt: new Date().toISOString() };
  await writeCoachRecord(COACH_STATE_KEY, LS_STATE_KEY, next, next.updatedAt);
  await enqueueSyncDirty([
    {
      domain: 'coach_state',
      recordId: COACH_STATE_KEY,
      deleted: false,
      updatedAt: next.updatedAt
    }
  ]);
  return next;
}

export async function loadCoachSchedule(): Promise<CoachScheduleConfig> {
  return readCoachRecord(
    COACH_SCHEDULE_KEY,
    LS_SCHEDULE_KEY,
    createDefaultCoachSchedule
  );
}

export async function saveCoachSchedule(
  schedule: CoachScheduleConfig
): Promise<CoachScheduleConfig> {
  const next: CoachScheduleConfig = {
    ...schedule,
    updatedAt: new Date().toISOString()
  };
  await writeCoachRecord(
    COACH_SCHEDULE_KEY,
    LS_SCHEDULE_KEY,
    next,
    next.updatedAt
  );
  await enqueueSyncDirty([
    {
      domain: 'coach_state',
      recordId: COACH_SCHEDULE_KEY,
      deleted: false,
      updatedAt: next.updatedAt
    }
  ]);
  return next;
}

export async function loadCoachWeekPlan(): Promise<CoachWeekPlan> {
  return readCoachRecord(COACH_WEEK_PLAN_KEY, LS_WEEK_PLAN_KEY, () =>
    createDefaultCoachWeekPlan()
  );
}

export async function saveCoachWeekPlan(
  plan: CoachWeekPlan
): Promise<CoachWeekPlan> {
  const next: CoachWeekPlan = { ...plan, updatedAt: new Date().toISOString() };
  await writeCoachRecord(
    COACH_WEEK_PLAN_KEY,
    LS_WEEK_PLAN_KEY,
    next,
    next.updatedAt
  );
  await enqueueSyncDirty([
    {
      domain: 'coach_state',
      recordId: COACH_WEEK_PLAN_KEY,
      deleted: false,
      updatedAt: next.updatedAt
    }
  ]);
  return next;
}

export async function loadCoachWeaknesses(): Promise<CoachWeaknessEntry[]> {
  return readCoachRecord(COACH_WEAKNESS_KEY, LS_WEAKNESS_KEY, () => []);
}

export async function saveCoachWeaknesses(
  items: CoachWeaknessEntry[]
): Promise<CoachWeaknessEntry[]> {
  const updatedAt = new Date().toISOString();
  await writeCoachRecord(COACH_WEAKNESS_KEY, LS_WEAKNESS_KEY, items, updatedAt);
  await enqueueSyncDirty([
    {
      domain: 'coach_state',
      recordId: COACH_WEAKNESS_KEY,
      deleted: false,
      updatedAt
    }
  ]);
  return items;
}

export async function loadCoachExamLocks(): Promise<CoachExamLockEntry[]> {
  return readCoachRecord(
    COACH_EXAM_LOCKS_KEY,
    COACH_EXAM_LOCKS_FALLBACK_KEY,
    () => []
  );
}

export async function saveCoachExamLocks(
  locks: CoachExamLockEntry[]
): Promise<CoachExamLockEntry[]> {
  const updatedAt = new Date().toISOString();
  await writeCoachRecord(
    COACH_EXAM_LOCKS_KEY,
    COACH_EXAM_LOCKS_FALLBACK_KEY,
    locks,
    updatedAt
  );
  await enqueueSyncDirty([
    {
      domain: 'coach_state',
      recordId: COACH_EXAM_LOCKS_KEY,
      deleted: false,
      updatedAt
    }
  ]);
  return locks;
}

// ---------------- 2. 错题旁路元数据（按单条 mistakeId 入脏队列） ----------------

export async function loadMistakeCoachMetaMap(): Promise<
  Record<string, MistakeCoachMeta>
> {
  const raw = await readCoachRecord<Record<string, MistakeCoachMeta>>(
    COACH_MISTAKE_META_KEY,
    LS_MISTAKE_META_KEY,
    () => ({})
  );
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return raw;
}

export async function listMistakeCoachMetas(): Promise<MistakeCoachMeta[]> {
  const map = await loadMistakeCoachMetaMap();
  return Object.values(map);
}

export async function upsertMistakeCoachMetas(
  entries: ReadonlyArray<MistakeCoachMeta>
): Promise<Record<string, MistakeCoachMeta>> {
  if (entries.length === 0) return loadMistakeCoachMetaMap();
  const map = { ...(await loadMistakeCoachMetaMap()) };
  const nowIso = new Date().toISOString();
  const dirtyEntries = [];

  for (const item of entries) {
    const clean: MistakeCoachMeta = {
      ...item,
      updatedAt: item.updatedAt || nowIso
    };
    map[clean.mistakeId] = clean;
    dirtyEntries.push({
      domain: 'mistake_meta' as const,
      recordId: clean.mistakeId,
      deleted: false,
      updatedAt: clean.updatedAt
    });
  }

  await writeCoachRecord(COACH_MISTAKE_META_KEY, LS_MISTAKE_META_KEY, map, nowIso);
  await enqueueSyncDirty(dirtyEntries);
  return map;
}

function allocateNextMistakeCode(
  existingMetas: ReadonlyArray<MistakeCoachMeta>
): string {
  let maxNum = 0;
  for (const m of existingMetas) {
    const match = /^E(\d+)$/i.exec(m.code.trim());
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  const next = maxNum + 1;
  return `E${String(next).padStart(3, '0')}`;
}

/**
 * 为已收录错题自动生成/更新教练回炉元数据，并排入下一个未满每日回炉上限的复习槽位
 * - 供「诊断卡一键入回炉」与 PersonalAgent `manage_mistakes_and_guide(add)` 共享
 */
export async function scheduleMistakeForCoachReview(params: {
  mistakeId: string;
  title: string;
  subjectId?: string;
  errType?: CoachErrorCategory;
  source?: string;
  triggerSignal?: string;
  fastRoute?: string;
  preferredDueDate?: string;
  todayKey?: string;
}): Promise<MistakeCoachMeta> {
  const todayKey = params.todayKey ?? getLocalDateKey();
  const [schedule, allMetas] = await Promise.all([
    loadCoachSchedule(),
    listMistakeCoachMetas()
  ]);
  const existing = allMetas.find((m) => m.mistakeId === params.mistakeId);
  const dueDate =
    params.preferredDueDate && /^\d{4}-\d{2}-\d{2}$/.test(params.preferredDueDate)
      ? params.preferredDueDate
      : findNextAvailableReviewDate({
          fromDate: addDaysToDateKey(todayKey, 1),
          schedule,
          existingMetas: allMetas,
          excludeMistakeId: params.mistakeId
        });
  const nowIso = new Date().toISOString();
  const entry: MistakeCoachMeta = {
    mistakeId: params.mistakeId,
    code: existing?.code ?? allocateNextMistakeCode(allMetas),
    title: params.title.trim().slice(0, 60) || existing?.title || '诊断错题',
    subjectId: params.subjectId ?? existing?.subjectId,
    servesGoal: existing?.servesGoal,
    kind: existing?.kind ?? 'error',
    errType: params.errType ?? existing?.errType ?? '步骤',
    source: params.source ?? existing?.source ?? '诊断卡',
    dueDate,
    confirmed: true,
    scheduleDone: false,
    independentPasses: existing?.independentPasses ?? 0,
    examPriority: existing?.examPriority ?? 50,
    triggerSignal: params.triggerSignal ?? existing?.triggerSignal,
    fastRoute: params.fastRoute ?? existing?.fastRoute,
    lastAttemptDate: existing?.lastAttemptDate,
    lastAttemptMode: existing?.lastAttemptMode,
    updatedAt: nowIso
  };
  await upsertMistakeCoachMetas([entry]);
  return entry;
}

// ---------------- 3. 每日 Journal（按日期 YYYY-MM-DD 独立分片存储与同步） ----------------

export async function loadCoachJournal(
  dateKey: string
): Promise<CoachJournalRecord | null> {
  const lsMap = readLs<Record<string, CoachJournalRecord>>(LS_JOURNALS_KEY) ?? {};
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    return lsMap[dateKey] ?? null;
  }
  try {
    const rec = await db.pluginData.get([
      COACH_PLUGIN_ID,
      `${COACH_JOURNAL_KEY_PREFIX}${dateKey}`
    ]);
    if (rec?.value && typeof rec.value === 'object') {
      return rec.value as CoachJournalRecord;
    }
    return lsMap[dateKey] ?? null;
  } catch {
    return lsMap[dateKey] ?? null;
  }
}

export async function listCoachJournals(): Promise<CoachJournalRecord[]> {
  const lsMap = readLs<Record<string, CoachJournalRecord>>(LS_JOURNALS_KEY) ?? {};
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    return Object.values(lsMap).sort((a, b) => a.date.localeCompare(b.date));
  }
  try {
    const rows = await db.pluginData
      .where('pluginId')
      .equals(COACH_PLUGIN_ID)
      .toArray();
    const list: CoachJournalRecord[] = [];
    for (const row of rows) {
      if (
        row.key.startsWith(COACH_JOURNAL_KEY_PREFIX) &&
        row.value &&
        typeof row.value === 'object'
      ) {
        list.push(row.value as CoachJournalRecord);
      }
    }
    return list.sort((a, b) => a.date.localeCompare(b.date));
  } catch {
    return Object.values(lsMap).sort((a, b) => a.date.localeCompare(b.date));
  }
}

export async function saveCoachJournal(
  record: CoachJournalRecord
): Promise<CoachJournalRecord> {
  const nowIso = new Date().toISOString();
  const next: CoachJournalRecord = { ...record, updatedAt: nowIso };
  const lsMap = readLs<Record<string, CoachJournalRecord>>(LS_JOURNALS_KEY) ?? {};
  // localStorage 镜像保留最近 21 天防配额膨胀
  lsMap[next.date] = next;
  const sortedDates = Object.keys(lsMap).sort();
  if (sortedDates.length > 21) {
    for (const oldDate of sortedDates.slice(0, sortedDates.length - 21)) {
      delete lsMap[oldDate];
    }
  }
  writeLs(LS_JOURNALS_KEY, lsMap);

  const ready = await ensureDexieReady();
  if (ready.ok && !ready.fallbackToLocalStorage) {
    try {
      await db.pluginData.put({
        pluginId: COACH_PLUGIN_ID,
        key: `${COACH_JOURNAL_KEY_PREFIX}${next.date}`,
        value: next,
        updatedAt: nowIso
      });
    } catch {
      // 忽略异常，已写 localStorage 镜像
    }
  }

  await enqueueSyncDirty([
    {
      domain: 'coach_journal',
      recordId: next.date,
      deleted: false,
      updatedAt: nowIso
    }
  ]);

  return next;
}

/**
 * 确定性加载或生成某天 Journal（只刷新 planBoxes，绝不破坏用户已勾 actual）
 */
export async function ensureCoachJournalForDate(
  targetDate: string
): Promise<CoachJournalRecord> {
  const [existing, state, schedule, weekPlan, metas] = await Promise.all([
    loadCoachJournal(targetDate),
    loadCoachState(),
    loadCoachSchedule(),
    loadCoachWeekPlan(),
    listMistakeCoachMetas()
  ]);

  const refreshed = buildOrRefreshJournal({
    existing,
    targetDate,
    state,
    schedule,
    mistakeMetas: metas,
    bottleneck: weekPlan.bottleneck
  });

  if (!existing) {
    return saveCoachJournal(refreshed);
  }
  return refreshed;
}

/**
 * 在用户修改课程游标/排课模板/考试后，立刻刷新并落盘某天 planBoxes（严格保留 actual）并入同步队列
 */
export async function refreshAndSaveCoachJournal(
  targetDate: string
): Promise<CoachJournalRecord> {
  const refreshed = await ensureCoachJournalForDate(targetDate);
  return saveCoachJournal(refreshed);
}

/**
 * 统一提交目标日期的闭卷诊断题成绩：
 * - 保留原 `actual.submitted` 不提前置 `true`，确保白天做完诊断后当晚 21:00 仍提醒晚间汇报
 * - 周审计与晚间汇报上下文均独立读取 diagnostics，不受 submitted 标记影响
 */
export async function submitCoachDiagnosticsForDate(params: {
  diagnostics: CoachDiagnosticActual[];
  stuckPoint?: string;
  journalDate: string;
  messageId?: string;
}): Promise<CoachJournalRecord> {
  const { diagnostics, stuckPoint, journalDate, messageId } = params;
  const journal = await ensureCoachJournalForDate(journalDate);
  const nowIso = new Date().toISOString();
  const nextByMsg = messageId
    ? {
        ...(journal.actual.diagnosticsByMessageId ?? {}),
        [messageId]: {
          diagnostics,
          ...(stuckPoint ? { stuckPoint } : {}),
          savedAt: nowIso
        }
      }
    : journal.actual.diagnosticsByMessageId;

  return saveCoachJournal({
    ...journal,
    actual: {
      ...journal.actual,
      diagnostics,
      ...(messageId ? { diagnosticMessageId: messageId } : {}),
      ...(nextByMsg ? { diagnosticsByMessageId: nextByMsg } : {}),
      stuckPoint: stuckPoint || journal.actual.stuckPoint,
      submitted: journal.actual.submitted,
      updatedAt: nowIso
    }
  });
}

/**
 * 将某套诊断题快照持久化至对应目标日期 `CoachJournalRecord.diagnosticPrompt`
 * - 同日多套诊断题以 `createdAt` 最新者为准；相同消息且内容未变则幂等跳过写盘
 */
export async function saveCoachDiagnosticPromptForDate(params: {
  targetDate: string;
  messageId: string;
  rawText: string;
  createdAt: string;
}): Promise<CoachJournalRecord> {
  const { targetDate, messageId, rawText, createdAt } = params;
  const journal = await ensureCoachJournalForDate(targetDate);
  const existing = journal.diagnosticPrompt;
  if (existing) {
    if (existing.messageId === messageId && existing.rawText === rawText) {
      return journal;
    }
    const existingMs = Date.parse(existing.createdAt);
    const nextMs = Date.parse(createdAt);
    if (
      Number.isFinite(existingMs) &&
      Number.isFinite(nextMs) &&
      existingMs > nextMs
    ) {
      return journal;
    }
  }

  return saveCoachJournal({
    ...journal,
    diagnosticPrompt: {
      messageId,
      rawText,
      createdAt
    }
  });
}

// ---------------- 4. 「本周教练 Wxx」双轨独立线程与周日自动封存滚周 ----------------

export async function loadActiveCoachWeekThreadMeta(
  todayKey = getLocalDateKey()
): Promise<CoachWeeklyThreadMeta> {
  const bounds = getCoachWeekBounds(todayKey);
  const existing = await readCoachRecord<CoachWeeklyThreadMeta | null>(
    COACH_WEEK_THREAD_META_KEY,
    LS_WEEK_THREAD_META_KEY,
    () => null
  );
  if (existing && !existing.archived && existing.weekCode === bounds.weekCode) {
    return {
      ...existing,
      contextSummary:
        typeof existing.contextSummary === 'string'
          ? existing.contextSummary
          : '',
      summarizedCount:
        typeof existing.summarizedCount === 'number' &&
        Number.isFinite(existing.summarizedCount)
          ? Math.max(0, Math.floor(existing.summarizedCount))
          : 0
    };
  }
  const fresh: CoachWeeklyThreadMeta = {
    weekCode: bounds.weekCode,
    startDate: bounds.startDate,
    endDate: bounds.endDate,
    archived: false,
    messageCount: 0,
    contextSummary: '',
    summarizedCount: 0,
    updatedAt: new Date().toISOString()
  };
  await writeCoachRecord(
    COACH_WEEK_THREAD_META_KEY,
    LS_WEEK_THREAD_META_KEY,
    fresh,
    fresh.updatedAt
  );
  return fresh;
}

export async function saveActiveCoachWeekThreadMeta(
  meta: CoachWeeklyThreadMeta
): Promise<CoachWeeklyThreadMeta> {
  const nowIso = new Date().toISOString();
  const next: CoachWeeklyThreadMeta = {
    ...meta,
    contextSummary:
      typeof meta.contextSummary === 'string' ? meta.contextSummary.trim() : '',
    summarizedCount:
      typeof meta.summarizedCount === 'number' &&
      Number.isFinite(meta.summarizedCount)
        ? Math.max(0, Math.floor(meta.summarizedCount))
        : 0,
    updatedAt: nowIso
  };
  await writeCoachRecord(
    COACH_WEEK_THREAD_META_KEY,
    LS_WEEK_THREAD_META_KEY,
    next,
    nowIso
  );
  await enqueueSyncDirty([
    {
      domain: 'coach_thread',
      recordId: 'week_meta',
      deleted: false,
      updatedAt: nowIso
    }
  ]);
  return next;
}

export async function loadCoachWeekThreadMessages(
  weekCode: string
): Promise<PersonalAgentMessage[]> {
  const lsMap =
    readLs<Record<string, PersonalAgentMessage[]>>(LS_WEEK_THREAD_MSGS_KEY) ?? {};
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    return lsMap[weekCode] ?? [];
  }
  try {
    const rec = await db.pluginData.get([
      COACH_PLUGIN_ID,
      `${COACH_WEEK_THREAD_PREFIX}${weekCode}`
    ]);
    if (rec && Array.isArray(rec.value)) {
      return rec.value as PersonalAgentMessage[];
    }
    return lsMap[weekCode] ?? [];
  } catch {
    return lsMap[weekCode] ?? [];
  }
}

export async function saveCoachWeekThreadMessages(
  weekCode: string,
  messages: PersonalAgentMessage[]
): Promise<void> {
  const dropped = Math.max(0, messages.length - 60);
  const trimmed = messages.slice(-60);
  const nowIso = new Date().toISOString();
  const lsMap =
    readLs<Record<string, PersonalAgentMessage[]>>(LS_WEEK_THREAD_MSGS_KEY) ?? {};
  lsMap[weekCode] = trimmed;
  writeLs(LS_WEEK_THREAD_MSGS_KEY, lsMap);

  const ready = await ensureDexieReady();
  if (ready.ok && !ready.fallbackToLocalStorage) {
    try {
      await db.pluginData.put({
        pluginId: COACH_PLUGIN_ID,
        key: `${COACH_WEEK_THREAD_PREFIX}${weekCode}`,
        value: trimmed,
        updatedAt: nowIso
      });
    } catch {
      // 忽略异常
    }
  }

  const meta = await loadActiveCoachWeekThreadMeta();
  if (meta.weekCode === weekCode) {
    const prevSummarized =
      typeof meta.summarizedCount === 'number' &&
      Number.isFinite(meta.summarizedCount)
        ? Math.max(0, Math.floor(meta.summarizedCount))
        : 0;
    const nextSummarized = Math.max(
      0,
      Math.min(trimmed.length, prevSummarized - dropped)
    );
    await writeCoachRecord(
      COACH_WEEK_THREAD_META_KEY,
      LS_WEEK_THREAD_META_KEY,
      {
        ...meta,
        messageCount: trimmed.length,
        contextSummary: meta.contextSummary ?? '',
        summarizedCount: nextSummarized,
        updatedAt: nowIso
      },
      nowIso
    );
  }

  await enqueueSyncDirty([
    {
      domain: 'coach_thread',
      recordId: `week:${weekCode}`,
      deleted: false,
      updatedAt: nowIso
    },
    {
      domain: 'coach_thread',
      recordId: 'week_meta',
      deleted: false,
      updatedAt: nowIso
    }
  ]);
}

export async function listArchivedCoachWeekThreads(): Promise<
  ArchivedCoachWeekThread[]
> {
  return readCoachRecord<ArchivedCoachWeekThread[]>(
    COACH_ARCHIVED_THREADS_KEY,
    LS_ARCHIVED_THREADS_KEY,
    () => []
  );
}

/**
 * 周日审计确认后自动封存本周教练线程为只读周报，并开启下一周干净线程
 */
export async function archiveCurrentCoachWeekAndRollover(params: {
  todayKey?: string;
  nextBottleneck?: string;
  nextCuts?: string[];
}): Promise<{
  archivedWeekCode: string;
  nextMeta: CoachWeeklyThreadMeta;
  nextWeekPlan: CoachWeekPlan;
  carryoverWeaknessCount: number;
  carryoverReviewCount: number;
}> {
  const todayKey = params.todayKey ?? getLocalDateKey();
  const nowIso = new Date().toISOString();
  const curMeta = await loadActiveCoachWeekThreadMeta(todayKey);
  const curMsgs = await loadCoachWeekThreadMessages(curMeta.weekCode);

  const archivedList = await listArchivedCoachWeekThreads();
  const archivedEntry: ArchivedCoachWeekThread = {
    meta: {
      ...curMeta,
      archived: true,
      archivedAt: nowIso,
      messageCount: curMsgs.length,
      updatedAt: nowIso
    },
    messages: curMsgs
  };
  const nextArchived = [
    archivedEntry,
    ...archivedList.filter((a) => a.meta.weekCode !== curMeta.weekCode)
  ].slice(0, 12);
  await writeCoachRecord(
    COACH_ARCHIVED_THREADS_KEY,
    LS_ARCHIVED_THREADS_KEY,
    nextArchived,
    nowIso
  );

  // 开启下一周（当前周结束日 + 1 天即下周一）
  const nextMonday = addDaysToDateKey(curMeta.endDate, 1);
  const nextBounds = getCoachWeekBounds(nextMonday);
  const nextMeta: CoachWeeklyThreadMeta = {
    weekCode: nextBounds.weekCode,
    startDate: nextBounds.startDate,
    endDate: nextBounds.endDate,
    archived: false,
    messageCount: 0,
    contextSummary: '',
    summarizedCount: 0,
    updatedAt: nowIso
  };
  await writeCoachRecord(
    COACH_WEEK_THREAD_META_KEY,
    LS_WEEK_THREAD_META_KEY,
    nextMeta,
    nowIso
  );

  await enqueueSyncDirty([
    {
      domain: 'coach_thread',
      recordId: 'archived_weeks',
      deleted: false,
      updatedAt: nowIso
    },
    {
      domain: 'coach_thread',
      recordId: 'week_meta',
      deleted: false,
      updatedAt: nowIso
    }
  ]);

  // 同步更新周计划并保留本周审计留档
  const [weekPlan, journals, metas, weaknesses] = await Promise.all([
    loadCoachWeekPlan(),
    listCoachJournals(),
    listMistakeCoachMetas(),
    loadCoachWeaknesses()
  ]);
  const auditSummary = computeWeeklyAuditSummary({
    weekCode: curMeta.weekCode,
    startDate: curMeta.startDate,
    endDate: curMeta.endDate,
    journals,
    mistakeMetas: metas,
    nowIso
  });

  // 汇总上周未清零的薄弱点与待回炉错题，作为新周线程的开场接续摘要，避免滚周断档
  const unresolvedWeaknesses = weaknesses
    .filter((w) => w.status === 'blocked' || w.status === 'partial')
    .slice(0, 6);
  const pendingReviews = metas
    .filter((m) => !m.scheduleDone && Boolean(m.dueDate) && m.dueDate <= nextMonday)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .slice(0, 8);

  const fmtPct = (v: number | null) =>
    v === null ? '—' : `${Math.round(v * 100)}%`;
  const carryoverLines: string[] = [
    `已封存 **${curMeta.weekCode}**（${curMeta.startDate} ~ ${curMeta.endDate}）为只读周报，正式开启 **${nextBounds.weekCode}**（${nextBounds.startDate} ~ ${nextBounds.endDate}）。`,
    '',
    `### 上周三率归档`,
    `- 盒子完成率：**${fmtPct(auditSummary.completionRate)}**（${auditSummary.boxesDone}/${auditSummary.boxesPlanned}）｜闭卷独立诊断：**${fmtPct(auditSummary.diagIndependentRate)}**｜回炉率：**${fmtPct(auditSummary.reviewRate)}**`
  ];
  const resolvedBottleneck = params.nextBottleneck?.trim() || weekPlan.bottleneck;
  if (resolvedBottleneck) {
    carryoverLines.push(`- 本周主瓶颈：**${resolvedBottleneck}**`);
  }
  if (unresolvedWeaknesses.length > 0) {
    carryoverLines.push('', `### 上周遗留未清零薄弱点（${unresolvedWeaknesses.length} 项）`);
    for (const w of unresolvedWeaknesses) {
      carryoverLines.push(
        `- [${w.status === 'blocked' ? '受阻' : '部分通过'}] **${w.domain}**（独立迁移 ${w.migrationPasses} 次）`
      );
    }
  }
  if (pendingReviews.length > 0) {
    carryoverLines.push('', `### 带入本周到期/积压回炉（${pendingReviews.length} 道）`);
    for (const m of pendingReviews) {
      carryoverLines.push(`- **${m.code}** ${m.title}（原排期 ${m.dueDate}）`);
    }
  }
  if (unresolvedWeaknesses.length === 0 && pendingReviews.length === 0) {
    carryoverLines.push('', '上周无积压薄弱点或逾期回炉，本周可轻装上阵推进新章节。');
  }

  const carryoverOpeningMsg: PersonalAgentMessage = {
    id: `coach_rollover_${nextBounds.weekCode}_${Date.now()}`,
    role: 'assistant',
    text: carryoverLines.join('\n'),
    createdAt: nowIso,
    agentName: '学习教练',
    agentBadge: '🧭',
    isBriefing: true
  };
  await saveCoachWeekThreadMessages(nextMeta.weekCode, [carryoverOpeningMsg]);
  nextMeta.messageCount = 1;
  await writeCoachRecord(
    COACH_WEEK_THREAD_META_KEY,
    LS_WEEK_THREAD_META_KEY,
    nextMeta,
    nowIso
  );

  const nextWeekPlan = await saveCoachWeekPlan({
    weekCode: nextBounds.weekCode,
    startDate: nextBounds.startDate,
    endDate: nextBounds.endDate,
    bottleneck: resolvedBottleneck,
    cuts:
      params.nextCuts && params.nextCuts.length > 0
        ? params.nextCuts
        : weekPlan.cuts,
    notDoing: weekPlan.notDoing,
    history: [
      auditSummary,
      ...weekPlan.history.filter((h) => h.weekCode !== auditSummary.weekCode)
    ].slice(0, 16),
    updatedAt: nowIso
  });

  return {
    archivedWeekCode: curMeta.weekCode,
    nextMeta,
    nextWeekPlan,
    carryoverWeaknessCount: unresolvedWeaknesses.length,
    carryoverReviewCount: pendingReviews.length
  };
}

// ---------------- 5. 极简今日主页自适应单行行动胶囊（纯函数，便于单测） ----------------

export type HomeAdaptivePillKind =
  | 'weekly_audit'
  | 'evening_report'
  | 'active_box'
  | 'all_done';

export interface HomeAdaptivePillModel {
  kind: HomeAdaptivePillKind;
  label: string;
  cta: string;
  urgent: boolean;
  boxId?: string;
  targetTrack: 'coach' | 'general';
}

export interface HomeCoachMinimalSnapshot {
  dueReviewCount: number;
  nearestExam?: {
    title: string;
    daysLeft: number;
  };
  pill: HomeAdaptivePillModel | null;
}

/**
 * 纯函数：根据当前本地时间与今日学习盒/周审计状态，生成今日主页唯一的安静行动胶囊
 * - 周日 >= 20:30 且本周未审计 → 周审计
 * - 任意日 >= 21:00 且今日未提交实际 → 晚间汇报
 * - 白天 / 21:00 前 → 高亮当前/下一个未完成学习盒
 * - 今日全部盒已完成 → 轻量完成提示
 */
export function resolveHomeAdaptivePill(params: {
  now: Date;
  todayJournal: CoachJournalRecord | null;
  weekPlan: CoachWeekPlan;
  schedule: CoachScheduleConfig;
  alreadyAuditedThisWeek?: boolean;
}): HomeAdaptivePillModel | null {
  const {
    now,
    todayJournal,
    weekPlan,
    schedule,
    alreadyAuditedThisWeek = false
  } = params;

  const dateKey = getLocalDateKey(now);
  const weekday = getCoachWeekday(dateKey);
  const minutesNow = now.getHours() * 60 + now.getMinutes();

  // 1. 周审计日（默认周日）20:30 后且本周尚未审计
  if (
    weekday === schedule.weeklyAuditWeekday &&
    minutesNow >= 20 * 60 + 30 &&
    !alreadyAuditedThisWeek
  ) {
    return {
      kind: 'weekly_audit',
      label: `${weekPlan.weekCode} 周审计就绪`,
      cta: '2 分钟审计',
      urgent: true,
      targetTrack: 'coach'
    };
  }

  // 2. 每晚 21:00 后且当日实际尚未提交
  if (
    minutesNow >= 21 * 60 &&
    todayJournal &&
    !todayJournal.actual.submitted
  ) {
    const total = todayJournal.planBoxes.length;
    const done = todayJournal.actual.boxResults.filter(
      (b) => b.status === 'done'
    ).length;
    return {
      kind: 'evening_report',
      label:
        total > 0
          ? `今日 ${done}/${total} 盒待结算`
          : '今日晚间复盘窗口已开',
      cta: '晚间汇报',
      urgent: true,
      targetTrack: 'coach'
    };
  }

  if (!todayJournal || todayJournal.planBoxes.length === 0) {
    return null;
  }

  // 3. 白天执行态：挑出首个未完成的学习盒
  const pendingBox = todayJournal.planBoxes.find((box) => {
    const res = todayJournal.actual.boxResults.find((r) => r.boxId === box.id);
    return !res || res.status === 'pending';
  });

  if (pendingBox) {
    const subjectPart = pendingBox.subjectName
      ? `${pendingBox.kindLabel}${pendingBox.subjectName}`
      : pendingBox.kindLabel;
    return {
      kind: 'active_box',
      label: `${pendingBox.start} 盒${pendingBox.index} · ${subjectPart}`,
      cta: pendingBox.kind === 'review' ? '开始回炉' : '开始本盒',
      urgent: false,
      boxId: pendingBox.id,
      targetTrack: 'coach'
    };
  }

  return {
    kind: 'all_done',
    label: `今日 ${todayJournal.planBoxes.length} 个学习盒已清零`,
    cta: '查看进度',
    urgent: false,
    targetTrack: 'coach'
  };
}

/**
 * 供今日主页按需拉取的极简教练摘要（不渲染大卡片，仅提供顶部摘要数字 + 单行行动胶囊）
 */
export async function loadHomeCoachMinimalSnapshot(
  now = new Date()
): Promise<HomeCoachMinimalSnapshot> {
  const todayKey = getLocalDateKey(now);
  const [state, schedule, weekPlan, metas] = await Promise.all([
    loadCoachState(),
    loadCoachSchedule(),
    loadCoachWeekPlan(),
    listMistakeCoachMetas()
  ]);

  const dueReviewCount = selectDueReviewMistakes(metas, todayKey).length;

  const upcomingExams = state.exams
    .map((ex) => ({
      title: ex.title,
      daysLeft: computeDaysUntilDeadline(ex.date, todayKey)
    }))
    .filter((x): x is { title: string; daysLeft: number } => x.daysLeft !== null && x.daysLeft >= 0)
    .sort((a, b) => a.daysLeft - b.daysLeft);

  const todayJournal = await ensureCoachJournalForDate(todayKey);
  const alreadyAuditedThisWeek = weekPlan.history.some(
    (h) => h.weekCode === weekPlan.weekCode
  );

  const pill = resolveHomeAdaptivePill({
    now,
    todayJournal,
    weekPlan,
    schedule,
    alreadyAuditedThisWeek
  });

  return {
    dueReviewCount,
    nearestExam: upcomingExams[0],
    pill
  };
}

/**
 * 供 PersonalAgent L0 实时快照使用的轻量教练摘要（不含大体积正文）
 */
export async function loadPersonalAgentCoachSummary(
  todayKey = getLocalDateKey()
): Promise<PersonalAgentCoachSummary> {
  const [state, weekPlan, metas, todayJournal] = await Promise.all([
    loadCoachState(),
    loadCoachWeekPlan(),
    listMistakeCoachMetas(),
    ensureCoachJournalForDate(todayKey)
  ]);

  const dueReviewCount = selectDueReviewMistakes(metas, todayKey).length;
  const boxesTotal = todayJournal.planBoxes.length;
  const boxesDone = todayJournal.planBoxes.filter(
    (b) =>
      todayJournal.actual.boxResults.find((r) => r.boxId === b.id)?.status ===
      'done'
  ).length;
  const upcomingExams = state.exams
    .map((ex) => ({
      title: ex.title,
      daysLeft: computeDaysUntilDeadline(ex.date, todayKey)
    }))
    .filter(
      (x): x is { title: string; daysLeft: number } =>
        x.daysLeft !== null && x.daysLeft >= 0
    )
    .sort((a, b) => a.daysLeft - b.daysLeft);

  return {
    weekCode: weekPlan.weekCode,
    highPressureMode: Boolean(todayJournal.actual.highPressureFallback),
    boxesDone,
    boxesTotal,
    eveningReported: Boolean(todayJournal.actual.submitted),
    dueReviewCount,
    nearestExamTitle: upcomingExams[0]?.title,
    nearestExamDaysLeft: upcomingExams[0]?.daysLeft
  };
}
