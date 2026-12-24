/**
 * 个人学习计划（DDL 倒计时 + 每日待办）与个人 Agent 常驻单线程本地仓储
 * - 统一存在 Dexie `pluginData`（零改动 SCHEMA_VERSION = 1，不污染普通会话列表）
 * - 日期与倒计时计算为纯函数，零 DOM 依赖，便于 node:test 覆盖
 */

import type {
  DailyTodoItem,
  DeadlinePriority,
  PersonalAgentMessage,
  StudyDeadlineItem,
  StudyPlanData,
  StudyTodoLinkedTab
} from '../../types/personalAgent';
import { db } from './database';
import { ensureDexieReady } from './migration';

export const STUDY_PLAN_PLUGIN_ID = 'builtin-study-plan';
export const STUDY_PLAN_DATA_KEY = 'plan_v1';
export const PERSONAL_AGENT_PLUGIN_ID = 'builtin-personal-agent';
export const PERSONAL_AGENT_THREAD_KEY = 'thread_v1';

const MAX_DEADLINES = 40;
const MAX_TODOS = 80;
const MAX_AGENT_MESSAGES = 60;

export function getLocalDateKey(baseDate = new Date()): string {
  const y = baseDate.getFullYear();
  const m = String(baseDate.getMonth() + 1).padStart(2, '0');
  const d = String(baseDate.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const match = dateKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return getLocalDateKey();
  const dt = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]) + deltaDays
  );
  return getLocalDateKey(dt);
}

/**
 * 计算某个 YYYY-MM-DD 截止日期距离 todayKey 的剩余天数（负数表示已逾期，0 表示今天截止）
 */
export function computeDaysUntilDeadline(
  dueDate: string,
  todayKey = getLocalDateKey()
): number | null {
  const dueMatch = (dueDate || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  const todayMatch = (todayKey || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!dueMatch || !todayMatch) return null;

  const dueUtc = Date.UTC(
    Number(dueMatch[1]),
    Number(dueMatch[2]) - 1,
    Number(dueMatch[3])
  );
  const todayUtc = Date.UTC(
    Number(todayMatch[1]),
    Number(todayMatch[2]) - 1,
    Number(todayMatch[3])
  );
  return Math.round((dueUtc - todayUtc) / (24 * 60 * 60 * 1000));
}

export interface DeadlineWithDays extends StudyDeadlineItem {
  daysLeft: number | null;
}

export function sortActiveDeadlines(
  deadlines: ReadonlyArray<StudyDeadlineItem>,
  todayKey = getLocalDateKey()
): DeadlineWithDays[] {
  return deadlines
    .filter((d) => !d.completed)
    .map((d) => ({
      ...d,
      daysLeft: computeDaysUntilDeadline(d.dueDate, todayKey)
    }))
    .sort((a, b) => {
      const da = a.daysLeft ?? 9999;
      const dbVal = b.daysLeft ?? 9999;
      if (da !== dbVal) return da - dbVal;
      const prioOrder: Record<DeadlinePriority, number> = {
        high: 0,
        medium: 1,
        low: 2
      };
      return prioOrder[a.priority] - prioOrder[b.priority];
    });
}

export function getUrgentDeadlines(
  deadlines: ReadonlyArray<StudyDeadlineItem>,
  alertDays: number,
  todayKey = getLocalDateKey()
): DeadlineWithDays[] {
  return sortActiveDeadlines(deadlines, todayKey).filter(
    (item) => item.daysLeft !== null && item.daysLeft <= alertDays
  );
}

function createEmptyPlan(): StudyPlanData {
  return {
    deadlines: [],
    todos: [],
    updatedAt: new Date().toISOString()
  };
}

function sanitizePriority(raw: unknown): DeadlinePriority {
  if (raw === 'high' || raw === 'medium' || raw === 'low') return raw;
  return 'medium';
}

function sanitizeLinkedTab(raw: unknown): StudyTodoLinkedTab | undefined {
  if (
    raw === 'home' ||
    raw === 'chat' ||
    raw === 'notebook' ||
    raw === 'rag' ||
    raw === 'flashcards' ||
    raw === 'memory' ||
    raw === 'studio'
  ) {
    return raw;
  }
  return undefined;
}

export function sanitizeStudyPlanData(raw: unknown): StudyPlanData {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createEmptyPlan();
  }
  const obj = raw as Record<string, unknown>;
  const nowIso = new Date().toISOString();

  const deadlines: StudyDeadlineItem[] = [];
  if (Array.isArray(obj.deadlines)) {
    for (const item of obj.deadlines) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const d = item as Record<string, unknown>;
      const title = typeof d.title === 'string' ? d.title.trim().slice(0, 60) : '';
      const dueDate =
        typeof d.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d.dueDate.trim())
          ? d.dueDate.trim().slice(0, 10)
          : '';
      if (!title || !dueDate) continue;
      deadlines.push({
        id:
          typeof d.id === 'string' && d.id.trim()
            ? d.id.trim()
            : `ddl_${Date.now()}_${deadlines.length}`,
        title,
        dueDate,
        subject:
          typeof d.subject === 'string' && d.subject.trim()
            ? d.subject.trim().slice(0, 24)
            : undefined,
        priority: sanitizePriority(d.priority),
        note:
          typeof d.note === 'string' && d.note.trim()
            ? d.note.trim().slice(0, 140)
            : undefined,
        completed: d.completed === true ? true : undefined,
        createdAt: typeof d.createdAt === 'string' ? d.createdAt : nowIso,
        updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : nowIso
      });
      if (deadlines.length >= MAX_DEADLINES) break;
    }
  }

  const todos: DailyTodoItem[] = [];
  if (Array.isArray(obj.todos)) {
    for (const item of obj.todos) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const t = item as Record<string, unknown>;
      const title = typeof t.title === 'string' ? t.title.trim().slice(0, 80) : '';
      if (!title) continue;
      const date =
        typeof t.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(t.date.trim())
          ? t.date.trim().slice(0, 10)
          : getLocalDateKey();
      const mins =
        typeof t.estimatedMinutes === 'number' &&
        Number.isFinite(t.estimatedMinutes) &&
        t.estimatedMinutes > 0
          ? Math.min(240, Math.round(t.estimatedMinutes))
          : undefined;
      todos.push({
        id:
          typeof t.id === 'string' && t.id.trim()
            ? t.id.trim()
            : `todo_${Date.now()}_${todos.length}`,
        date,
        title,
        estimatedMinutes: mins,
        linkedTab: sanitizeLinkedTab(t.linkedTab),
        linkedDeadlineId:
          typeof t.linkedDeadlineId === 'string' && t.linkedDeadlineId.trim()
            ? t.linkedDeadlineId.trim()
            : undefined,
        completed: t.completed === true,
        createdAt: typeof t.createdAt === 'string' ? t.createdAt : nowIso,
        updatedAt: typeof t.updatedAt === 'string' ? t.updatedAt : nowIso
      });
      if (todos.length >= MAX_TODOS) break;
    }
  }

  return {
    deadlines,
    todos,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : nowIso
  };
}

export async function loadStudyPlan(): Promise<StudyPlanData> {
  await ensureDexieReady();
  try {
    const rec = await db.pluginData.get([
      STUDY_PLAN_PLUGIN_ID,
      STUDY_PLAN_DATA_KEY
    ]);
    return sanitizeStudyPlanData(rec?.value);
  } catch {
    return createEmptyPlan();
  }
}

export async function saveStudyPlan(plan: StudyPlanData): Promise<StudyPlanData> {
  await ensureDexieReady();
  const clean: StudyPlanData = {
    ...sanitizeStudyPlanData(plan),
    updatedAt: new Date().toISOString()
  };
  await db.pluginData.put({
    pluginId: STUDY_PLAN_PLUGIN_ID,
    key: STUDY_PLAN_DATA_KEY,
    value: clean,
    updatedAt: clean.updatedAt
  });
  return clean;
}

export async function loadPersonalAgentThread(): Promise<PersonalAgentMessage[]> {
  await ensureDexieReady();
  try {
    const rec = await db.pluginData.get([
      PERSONAL_AGENT_PLUGIN_ID,
      PERSONAL_AGENT_THREAD_KEY
    ]);
    if (!Array.isArray(rec?.value)) return [];
    return (rec.value as PersonalAgentMessage[]).slice(-MAX_AGENT_MESSAGES);
  } catch {
    return [];
  }
}

export async function savePersonalAgentThread(
  messages: PersonalAgentMessage[]
): Promise<void> {
  await ensureDexieReady();
  const trimmed = messages.slice(-MAX_AGENT_MESSAGES);
  await db.pluginData.put({
    pluginId: PERSONAL_AGENT_PLUGIN_ID,
    key: PERSONAL_AGENT_THREAD_KEY,
    value: trimmed,
    updatedAt: new Date().toISOString()
  });
}

export async function clearPersonalAgentThread(): Promise<void> {
  await savePersonalAgentThread([]);
}
