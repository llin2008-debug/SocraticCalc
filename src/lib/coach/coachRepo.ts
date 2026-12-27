/**
 * 每日学习教练本地持久化仓储与双轨线程管理器（v3-personal）
 * - 全部落入 Dexie pluginData['builtin-coach'] + localStorage 同步镜像（零改 SCHEMA_VERSION = 1）
 * - 每次写操作按细粒度 (domain, recordId) 自动写入 syncRepo 脏队列（coach_journal/YYYY-MM-DD、mistake_meta/<id> 等）
 * - 管理「本周教练 Wxx」周级线程与周日审计自动封存滚周
 */

import type {
  CoachExamLockEntry,
  CoachJournalRecord,
  CoachScheduleConfig,
  CoachState,
  CoachWeaknessEntry,
  CoachWeeklyThreadMeta,
  CoachWeekPlan,
  MistakeCoachMeta
} from '../../types/coach';
import type { PersonalAgentMessage } from '../../types/personalAgent';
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
import { computeWeeklyAuditSummary } from './coachAuditEngine';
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
    const merged = new Map<string, CoachJournalRecord>(Object.entries(lsMap));
    for (const row of rows) {
      if (
        row.key.startsWith(COACH_JOURNAL_KEY_PREFIX) &&
        row.value &&
        typeof row.value === 'object'
      ) {
        const j = row.value as CoachJournalRecord;
        merged.set(j.date, j);
      }
    }
    return Array.from(merged.values()).sort((a, b) =>
      a.date.localeCompare(b.date)
    );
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
    return existing;
  }
  const fresh: CoachWeeklyThreadMeta = {
    weekCode: bounds.weekCode,
    startDate: bounds.startDate,
    endDate: bounds.endDate,
    archived: false,
    messageCount: 0,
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
    await writeCoachRecord(
      COACH_WEEK_THREAD_META_KEY,
      LS_WEEK_THREAD_META_KEY,
      { ...meta, messageCount: trimmed.length, updatedAt: nowIso },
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
  const [weekPlan, journals, metas] = await Promise.all([
    loadCoachWeekPlan(),
    listCoachJournals(),
    listMistakeCoachMetas()
  ]);
  const auditSummary = computeWeeklyAuditSummary({
    weekCode: curMeta.weekCode,
    startDate: curMeta.startDate,
    endDate: curMeta.endDate,
    journals,
    mistakeMetas: metas,
    nowIso
  });

  const nextWeekPlan = await saveCoachWeekPlan({
    weekCode: nextBounds.weekCode,
    startDate: nextBounds.startDate,
    endDate: nextBounds.endDate,
    bottleneck: params.nextBottleneck?.trim() || weekPlan.bottleneck,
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
    nextWeekPlan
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
