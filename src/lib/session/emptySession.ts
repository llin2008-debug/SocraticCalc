/**
 * 空会话判定、复用与启动去重纯函数工具
 * 无浏览器/Dexie 依赖，便于 node:test 单元测试与运行时共享。
 */

export const DEFAULT_EMPTY_SESSION_TITLE = '新对话';
export const UNCLASSIFIED_ID = 'unclassified';

export interface EmptySessionLike {
  id: string;
  title: string;
  subjectId?: string;
  archived?: boolean;
  sessionKind?: 'study' | 'creator';
  examSetId?: string;
  questionId?: string;
  messages: ReadonlyArray<unknown>;
  updatedAt: string;
}

function parseTimestamp(iso: string): number {
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? ts : 0;
}

/**
 * 判断某会话是否为可复用的默认空会话（未归档、非创造模式、未绑定整卷题号、0 消息且标题为「新对话」）
 */
export function isEmptyDefaultSession(session: EmptySessionLike): boolean {
  if (session.archived) return false;
  if (session.sessionKind === 'creator') return false;
  if (session.examSetId || session.questionId) return false;
  if (session.messages.length > 0) return false;
  return session.title.trim() === DEFAULT_EMPTY_SESSION_TITLE;
}

/**
 * 判断某会话是否为未分类的默认空「新对话」壳
 */
export function isUnclassifiedEmptySession(session: EmptySessionLike): boolean {
  if (!isEmptyDefaultSession(session)) return false;
  const subj = session.subjectId?.trim();
  return !subj || subj === UNCLASSIFIED_ID;
}

function pickMostRecentSession<T extends EmptySessionLike>(
  candidates: ReadonlyArray<T>
): T {
  let best = candidates[0];
  let bestTs = parseTimestamp(best.updatedAt);
  for (let i = 1; i < candidates.length; i += 1) {
    const ts = parseTimestamp(candidates[i].updatedAt);
    if (ts > bestTs) {
      best = candidates[i];
      bestTs = ts;
    }
  }
  return best;
}

/**
 * 点击「+ 新建对话」时查找可复用的空会话：
 * 1. 若当前激活会话本身就是默认空会话，直接复用当前会话；
 * 2. 否则查找最近一条未分类的默认空「新对话」复用；
 * 3. 若不存在可用空会话，返回 null（允许新建 1 条）。
 */
export function findReusableEmptySession<T extends EmptySessionLike>(
  sessions: ReadonlyArray<T>,
  activeSessionId: string
): T | null {
  const active = sessions.find((s) => s.id === activeSessionId);
  if (active && isEmptyDefaultSession(active)) {
    return active;
  }

  const unclassifiedEmpties = sessions.filter(isUnclassifiedEmptySession);
  if (unclassifiedEmpties.length === 0) {
    return null;
  }

  return pickMostRecentSession(unclassifiedEmpties);
}

/**
 * 应用启动时一次性清理重复的 0 消息空「新对话」：
 * - 若当前激活会话位于重复空壳中，优先保留当前激活会话；
 * - 否则保留最近更新的 1 条空壳；
 * - 其余重复空壳移除并返回 removedIds 以便触发持久化落盘。
 */
export function dedupeEmptySessionsOnStartup<T extends EmptySessionLike>(
  sessions: ReadonlyArray<T>,
  activeSessionId: string
): {
  sessions: T[];
  activeSessionId: string;
  removedIds: string[];
} {
  const emptyShells = sessions.filter(isUnclassifiedEmptySession);
  if (emptyShells.length <= 1) {
    return {
      sessions: [...sessions],
      activeSessionId,
      removedIds: []
    };
  }

  const keepSession =
    emptyShells.find((s) => s.id === activeSessionId) ??
    pickMostRecentSession(emptyShells);

  const removeSet = new Set(
    emptyShells.filter((s) => s.id !== keepSession.id).map((s) => s.id)
  );

  const keptSessions = sessions.filter((s) => !removeSet.has(s.id));
  const nextActiveId = keptSessions.some((s) => s.id === activeSessionId)
    ? activeSessionId
    : keptSessions[0]?.id ?? activeSessionId;

  return {
    sessions: keptSessions,
    activeSessionId: nextActiveId,
    removedIds: Array.from(removeSet)
  };
}
