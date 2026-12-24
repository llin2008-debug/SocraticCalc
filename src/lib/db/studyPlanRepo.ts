/**
 * 个人学习计划（DDL 倒计时 + 每日待办）与个人 Agent 常驻单线程本地仓储
 * - 统一存在 Dexie `pluginData`（零改动 SCHEMA_VERSION = 1，不污染普通会话列表）
 * - 日期与倒计时计算为纯函数，零 DOM 依赖，便于 node:test 覆盖
 */

import type {
  DailyTodoItem,
  DeadlinePriority,
  PersonalAgentMessage,
  PersonalAgentProfile,
  PersonalAgentThreadMeta,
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
export const PERSONAL_AGENT_META_KEY = 'meta_v1';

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
    raw === 'agent' ||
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
  const prevMeta = await loadPersonalAgentMeta();
  await savePersonalAgentMeta({
    ...prevMeta,
    unreadBriefing: false,
    contextSummary: '',
    summarizedCount: 0
  });
}

function createEmptyAgentMeta(): PersonalAgentThreadMeta {
  return {
    unreadBriefing: false,
    contextSummary: '',
    summarizedCount: 0,
    updatedAt: new Date().toISOString()
  };
}

export async function loadPersonalAgentMeta(): Promise<PersonalAgentThreadMeta> {
  await ensureDexieReady();
  try {
    const rec = await db.pluginData.get([
      PERSONAL_AGENT_PLUGIN_ID,
      PERSONAL_AGENT_META_KEY
    ]);
    if (!rec?.value || typeof rec.value !== 'object') {
      return createEmptyAgentMeta();
    }
    const obj = rec.value as Record<string, unknown>;
    return {
      lastBriefingDate:
        typeof obj.lastBriefingDate === 'string' ? obj.lastBriefingDate : undefined,
      unreadBriefing: obj.unreadBriefing === true,
      contextSummary:
        typeof obj.contextSummary === 'string' ? obj.contextSummary : '',
      summarizedCount:
        typeof obj.summarizedCount === 'number' && Number.isFinite(obj.summarizedCount)
          ? Math.max(0, Math.floor(obj.summarizedCount))
          : 0,
      updatedAt:
        typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date().toISOString()
    };
  } catch {
    return createEmptyAgentMeta();
  }
}

export async function savePersonalAgentMeta(
  meta: PersonalAgentThreadMeta
): Promise<PersonalAgentThreadMeta> {
  await ensureDexieReady();
  const next: PersonalAgentThreadMeta = {
    ...meta,
    updatedAt: new Date().toISOString()
  };
  await db.pluginData.put({
    pluginId: PERSONAL_AGENT_PLUGIN_ID,
    key: PERSONAL_AGENT_META_KEY,
    value: next,
    updatedAt: next.updatedAt
  });
  return next;
}

export async function markPersonalAgentBriefingRead(): Promise<void> {
  const meta = await loadPersonalAgentMeta();
  if (!meta.unreadBriefing) return;
  await savePersonalAgentMeta({ ...meta, unreadBriefing: false });
}

/** 供解题对话与错题本一键加入今日复习待办 */
export async function appendQuickDailyTodo(params: {
  title: string;
  estimatedMinutes?: number;
  linkedTab?: StudyTodoLinkedTab;
  dateKey?: string;
}): Promise<DailyTodoItem> {
  const plan = await loadStudyPlan();
  const todayKey = params.dateKey ?? getLocalDateKey();
  const nowIso = new Date().toISOString();
  const cleanTitle = params.title.trim().slice(0, 80);
  const existing = plan.todos.find(
    (t) => t.date === todayKey && t.title === cleanTitle && !t.completed
  );
  if (existing) return existing;

  const item: DailyTodoItem = {
    id: `todo_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    date: todayKey,
    title: cleanTitle,
    estimatedMinutes: params.estimatedMinutes,
    linkedTab: params.linkedTab,
    completed: false,
    createdAt: nowIso,
    updatedAt: nowIso
  };
  await saveStudyPlan({
    ...plan,
    todos: [...plan.todos, item]
  });
  return item;
}

/** 将今天之前未完成的遗留待办一键顺延到今天（自动去重） */
export async function carryOverUnfinishedTodos(
  todayKey = getLocalDateKey()
): Promise<number> {
  const plan = await loadStudyPlan();
  const nowIso = new Date().toISOString();
  const todayTitles = new Set(
    plan.todos.filter((t) => t.date === todayKey).map((t) => t.title)
  );
  let movedCount = 0;

  const nextTodos = plan.todos.map((t) => {
    if (!t.completed && t.date < todayKey && !todayTitles.has(t.title)) {
      movedCount += 1;
      todayTitles.add(t.title);
      return { ...t, date: todayKey, updatedAt: nowIso };
    }
    return t;
  });

  if (movedCount > 0) {
    await saveStudyPlan({ ...plan, todos: nextTodos });
  }
  return movedCount;
}

/** 纯函数：构建 0-Token 本地每日学习简报（零 API 消耗，贴合自定义人格） */
export function buildDailyBriefingContent(params: {
  profile: PersonalAgentProfile;
  studyPlan: StudyPlanData;
  dueFlashcardCount: number;
  pendingMistakeCount: number;
  todayKey?: string;
}): { text: string; carryOverCount: number; notifySummary: string } {
  const {
    profile,
    studyPlan,
    dueFlashcardCount,
    pendingMistakeCount,
    todayKey = getLocalDateKey()
  } = params;

  const activeDeadlines = sortActiveDeadlines(studyPlan.deadlines, todayKey);
  const urgent = getUrgentDeadlines(
    studyPlan.deadlines,
    profile.ddlAlertDays,
    todayKey
  );
  const carryOverTodos = studyPlan.todos.filter(
    (t) => !t.completed && t.date < todayKey
  );
  const todayTodos = studyPlan.todos.filter((t) => t.date === todayKey);

  const salutation = profile.userTitle ? `${profile.userTitle}，` : '';
  const opener =
    profile.style === 'strict'
      ? `${salutation}新的一天开始了，先把今天的重点进度盯紧：`
      : profile.style === 'warm'
        ? `${salutation}早安！帮你把今天的学习节奏整理好了，按自己的步调慢慢推进就好：`
        : `${salutation}今日学习简报（${todayKey}）：`;

  const lines: string[] = [opener, ''];

  if (urgent.length > 0) {
    const ddlText = urgent
      .slice(0, 3)
      .map((d) => {
        const left =
          d.daysLeft === null
            ? d.dueDate
            : d.daysLeft < 0
              ? `已逾期 ${Math.abs(d.daysLeft)} 天`
              : d.daysLeft === 0
                ? '今天截止'
                : `剩 ${d.daysLeft} 天`;
        return `**${d.title}**（${left}）`;
      })
      .join('、');
    lines.push(`- **临近 DDL 预警**：${ddlText}`);
  } else if (activeDeadlines.length > 0) {
    const first = activeDeadlines[0];
    lines.push(
      `- **近期 DDL**：${first.title}（${first.dueDate}${first.daysLeft !== null ? `，剩 ${first.daysLeft} 天` : ''}）`
    );
  }

  lines.push(
    `- **今日复习资产**：${dueFlashcardCount} 张到期抽认卡 · ${pendingMistakeCount} 道待复习错题`
  );

  if (carryOverTodos.length > 0) {
    lines.push(
      `- **历史未完待办**：有 ${carryOverTodos.length} 项昨日遗留任务（可点下方按钮一键顺延至今日）`
    );
  } else if (todayTodos.length > 0) {
    const pending = todayTodos.filter((t) => !t.completed).length;
    lines.push(`- **今日已排待办**：${pending}/${todayTodos.length} 项待完成`);
  } else {
    lines.push('- **今日待办**：尚未排程，点击下方按钮可立刻为你生成今日计划。');
  }

  const notifySummary =
    urgent.length > 0
      ? `${urgent[0].title}（${urgent[0].daysLeft === 0 ? '今天截止' : `剩 ${urgent[0].daysLeft} 天`}）· ${dueFlashcardCount} 张卡待刷 · ${pendingMistakeCount} 道错题`
      : `今日有 ${dueFlashcardCount} 张到期抽认卡、${pendingMistakeCount} 道待复习错题`;

  return {
    text: lines.join('\n'),
    carryOverCount: carryOverTodos.length,
    notifySummary
  };
}

/** 每日首次打开应用时静默检查并写入 0-Token 简报（可开关，不自动消耗 API 额度） */
export async function ensureDailyBriefingIfEnabled(params: {
  profile: PersonalAgentProfile;
  dueFlashcardCount: number;
  pendingMistakeCount: number;
  isAgentCurrentlyOpen?: boolean;
}): Promise<{ generated: boolean; unreadBriefing: boolean }> {
  const {
    profile,
    dueFlashcardCount,
    pendingMistakeCount,
    isAgentCurrentlyOpen = false
  } = params;
  const meta = await loadPersonalAgentMeta();
  if (!profile.dailyBriefingEnabled) {
    return { generated: false, unreadBriefing: meta.unreadBriefing };
  }

  const todayKey = getLocalDateKey();
  if (meta.lastBriefingDate === todayKey) {
    return { generated: false, unreadBriefing: meta.unreadBriefing };
  }

  const studyPlan = await loadStudyPlan();
  const hasAnythingMeaningful =
    dueFlashcardCount > 0 ||
    pendingMistakeCount > 0 ||
    studyPlan.deadlines.some((d) => !d.completed) ||
    studyPlan.todos.some((t) => !t.completed);

  if (!hasAnythingMeaningful) {
    await savePersonalAgentMeta({
      ...meta,
      lastBriefingDate: todayKey
    });
    return { generated: false, unreadBriefing: meta.unreadBriefing };
  }

  const { text, carryOverCount, notifySummary } = buildDailyBriefingContent({
    profile,
    studyPlan,
    dueFlashcardCount,
    pendingMistakeCount,
    todayKey
  });

  const existingThread = await loadPersonalAgentThread();
  const briefingMsg: PersonalAgentMessage = {
    id: `pa_brief_${todayKey}_${Date.now()}`,
    role: 'assistant',
    text,
    agentName: profile.name,
    agentBadge: profile.badge,
    isBriefing: true,
    briefingMeta: {
      dateKey: todayKey,
      carryOverCount
    },
    createdAt: new Date().toISOString()
  };

  await savePersonalAgentThread([...existingThread, briefingMsg]);
  const nextUnread = !isAgentCurrentlyOpen;
  await savePersonalAgentMeta({
    ...meta,
    lastBriefingDate: todayKey,
    unreadBriefing: nextUnread
  });

  // 可选浏览器桌面通知（仅在用户主动开启且浏览器已授权时静默发送）
  if (
    profile.browserNotifyEnabled &&
    typeof window !== 'undefined' &&
    'Notification' in window &&
    window.Notification.permission === 'granted'
  ) {
    try {
      new window.Notification(`${profile.name} · 今日学习简报`, {
        body: notifySummary,
        silent: true
      });
    } catch {
      // 忽略通知权限/环境受限
    }
  }

  return { generated: true, unreadBriefing: nextUnread };
}
