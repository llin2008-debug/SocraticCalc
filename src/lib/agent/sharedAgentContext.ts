/**
 * PersonalAgent 双轨共享事实上下文与长期记忆配额工具（纯函数、零 DOM 依赖）
 * - 日常轨与本周教练 Wxx 轨共享 L0 实时事实快照与经考前禁读锁脱敏的长期记忆
 * - 严格控制条数（<= 5）与字符预算（<= 600），防止 Prompt 膨胀
 * - 不涉及任何闲聊人设或自定义称呼（语气分轨由各轨道 Prompt 构造器各自负责）
 */

import type {
  PersonalAgentPageContext,
  StudyPlanData
} from '../../types/personalAgent';
import {
  computeDaysUntilDeadline,
  formatLocalDateTimeSnapshot,
  sortActiveDeadlines
} from '../db/studyPlanRepo';

export const SHARED_AGENT_MEMORY_MAX_ITEMS = 5;
export const SHARED_AGENT_MEMORY_MAX_CHARS = 600;

export const AGENT_TAB_DISPLAY_NAMES: Record<
  PersonalAgentPageContext['activeTab'],
  string
> = {
  home: '今日主页',
  agent: '个人学习管家',
  plan: '今日计划',
  chat: '解题对话',
  notebook: '错题本与学案工坊',
  rag: '真题库',
  flashcards: '抽认卡',
  memory: '长期记忆',
  studio: '创造工坊'
};

const SYNC_STATUS_LABELS: Record<
  NonNullable<PersonalAgentPageContext['syncSummary']>['status'],
  string
> = {
  disabled: '未开启',
  idle: '已同步',
  syncing: '同步中',
  offline_queued: '离线待推',
  error: '同步异常'
};

/**
 * 清洗、去重并限量裁剪共享长期记忆行（最多 5 条、总字符不超过 600）
 */
export function capSharedMemoryLines(
  lines: ReadonlyArray<string>,
  options?: {
    maxItems?: number;
    maxTotalChars?: number;
    excludeSubstrings?: ReadonlyArray<string>;
  }
): string[] {
  const maxItems = options?.maxItems ?? SHARED_AGENT_MEMORY_MAX_ITEMS;
  const maxTotalChars = options?.maxTotalChars ?? SHARED_AGENT_MEMORY_MAX_CHARS;
  const excludes = (options?.excludeSubstrings ?? [])
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length >= 2);

  const out: string[] = [];
  const seen = new Set<string>();
  let totalChars = 0;

  for (const raw of lines) {
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;
    const norm = cleaned.toLowerCase();
    if (seen.has(norm)) continue;
    if (excludes.some((ex) => norm.includes(ex))) continue;

    if (out.length >= maxItems) break;
    if (totalChars + cleaned.length > maxTotalChars && out.length > 0) {
      break;
    }

    const bounded =
      cleaned.length > maxTotalChars
        ? `${cleaned.slice(0, maxTotalChars - 1)}…`
        : cleaned;
    out.push(bounded);
    seen.add(norm);
    totalChars += bounded.length;
  }

  return out;
}

/**
 * 生成统一标注“已过考前禁读锁脱敏”的长期记忆段落（空时返回空串）
 */
export function formatSharedMemoryPromptBlock(
  lines: ReadonlyArray<string>,
  heading = '【相关长期记忆（已过考前禁读锁脱敏）】'
): string {
  if (lines.length === 0) return '';
  return `${heading}\n${lines.map((line) => `- ${line}`).join('\n')}`;
}

/**
 * 生成紧凑共享的 L0 实时应用事实快照（供教练轨精简注入，避免与既有学习盒重复膨胀）
 */
export function formatSharedL0FactLines(params: {
  pageContext?: PersonalAgentPageContext;
  studyPlan?: StudyPlanData;
  todayKey: string;
  now?: Date;
  fullAutoMode?: boolean;
  compactForCoach?: boolean;
}): string {
  const {
    pageContext,
    studyPlan,
    todayKey,
    now = new Date(),
    fullAutoMode = false,
    compactForCoach = false
  } = params;

  const timeSnap = formatLocalDateTimeSnapshot(now);
  const dateTimeBanner = `${todayKey}（当前时间 ${timeSnap.timeText} · ${timeSnap.periodLabel}）`;
  const lines: string[] = [`- 本地时间：${dateTimeBanner}`];

  if (pageContext) {
    lines.push(
      `- 当前页面：${AGENT_TAB_DISPLAY_NAMES[pageContext.activeTab]}（${pageContext.activeTab}）`
    );
    lines.push(
      `- 资产概览：到期抽认卡 ${pageContext.dueFlashcardCount} 张，待复习错题 ${pageContext.pendingMistakeCount} 道，会话 ${pageContext.sessionCount} 条（已归档 ${pageContext.archivedSessionCount} 条）`
    );
    if (pageContext.syncSummary) {
      const sync = pageContext.syncSummary;
      lines.push(
        `- 跨端同步：${SYNC_STATUS_LABELS[sync.status]}（待推 ${sync.pendingCount} 项，${sync.isOnline ? '在线' : '离线'}${
          sync.lastSyncedAt
            ? `，最近同步 ${sync.lastSyncedAt.slice(0, 16).replace('T', ' ')}`
            : ''
        }）`
      );
    }
  }

  lines.push(
    `- 权限状态：${fullAutoMode ? '完全权限已开启（L3 自动执行）' : '默认安全模式（L3 需用户确认）'}`
  );

  if (studyPlan) {
    const ddlLimit = compactForCoach ? 4 : 6;
    const todoLimit = compactForCoach ? 6 : 8;
    const activeDeadlines = sortActiveDeadlines(studyPlan.deadlines, todayKey);
    const todayTodos = studyPlan.todos.filter((t) => t.date === todayKey);
    const pendingToday = todayTodos.filter((t) => !t.completed);

    if (activeDeadlines.length === 0) {
      lines.push('- 临近 DDL：暂无');
    } else {
      const items = activeDeadlines.slice(0, ddlLimit).map((d) => {
        const days = computeDaysUntilDeadline(d.dueDate, todayKey);
        const countdown =
          days === null
            ? d.dueDate
            : days < 0
              ? `逾期${Math.abs(days)}天`
              : days === 0
                ? '今天截止'
                : `剩${days}天`;
        return `${d.title}(${countdown})`;
      });
      lines.push(`- 临近 DDL（${activeDeadlines.length}）：${items.join('；')}`);
    }

    if (todayTodos.length === 0) {
      lines.push('- 今日待办：暂无');
    } else {
      const items = todayTodos
        .slice(0, todoLimit)
        .map((t) => `${t.completed ? '☑' : '☐'}${t.title}`);
      lines.push(
        `- 今日待办（未完 ${pendingToday.length}/${todayTodos.length}）：${items.join('；')}`
      );
    }
  }

  return lines.join('\n');
}
