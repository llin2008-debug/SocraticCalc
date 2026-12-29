/**
 * 分域无冲突合并引擎与本地脏队列压实器（v3-personal）
 * - 纯函数、零 DOM/DB 依赖，可完整由 node:test 覆盖
 * - 核心目标：解决单人双端（手机 PWA ⇄ PC）离线/弱网并发修改不互相覆盖的问题
 */

import type { ChatSession, StoredChatMessage } from '../../components/chat/chatStorage';
import type {
  CoachBoxActual,
  CoachJournalRecord,
  CoachState,
  MistakeCoachMeta
} from '../../types/coach';
import type { FlashcardItem } from '../../types/flashcard';
import type { PersonalAgentMessage } from '../../types/personalAgent';
import type {
  SyncableRecord,
  SyncDirtyEntry,
  SyncMergeOutcome
} from '../../types/sync';

export function parseIsoTimestamp(iso?: string): number {
  if (!iso || typeof iso !== 'string') return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function maxIso(a?: string, b?: string): string {
  const ma = parseIsoTimestamp(a);
  const mb = parseIsoTimestamp(b);
  if (ma >= mb) return a || b || new Date().toISOString();
  return b || a || new Date().toISOString();
}

/**
 * 通用 LWW + 软删除墓碑合并（确定性收敛：同时间戳以远端为准，保证双端状态一致）
 */
export function mergeLwwRecord<T>(
  local: SyncableRecord<T> | null,
  remote: SyncableRecord<T>
): SyncMergeOutcome<T> {
  if (!local) {
    return {
      winner: 'remote',
      value: remote.deleted ? null : remote.value,
      deleted: remote.deleted,
      updatedAt: remote.updatedAt,
      needsPushBack: false
    };
  }

  const localMs = parseIsoTimestamp(local.updatedAt);
  const remoteMs = parseIsoTimestamp(remote.updatedAt);

  if (localMs > remoteMs) {
    return {
      winner: 'local',
      value: local.deleted ? null : local.value,
      deleted: local.deleted,
      updatedAt: local.updatedAt,
      needsPushBack: true
    };
  }

  // remoteMs >= localMs（含软删除墓碑，严格防止离线旧端让已删记录复活）
  return {
    winner: 'remote',
    value: remote.deleted ? null : remote.value,
    deleted: remote.deleted,
    updatedAt: remote.updatedAt,
    needsPushBack: false
  };
}

/**
 * 每日教练 Journal 分字段无冲突合并：
 * - planBoxes / elasticSlots 按 planUpdatedAt 独立比较
 * - actual（盒子勾选、诊断题独立得分、卡点）按 actual.updatedAt 独立比较
 * - coachOutput 按 coachOutput.generatedAt 独立比较
 * 确保「PC 刷新排期」与「手机勾选今日完成」绝不互相覆盖
 */
export function mergeCoachJournalRecord(
  local: SyncableRecord<CoachJournalRecord> | null,
  remote: SyncableRecord<CoachJournalRecord>
): SyncMergeOutcome<CoachJournalRecord> {
  if (!local || local.deleted || !local.value || remote.deleted || !remote.value) {
    return mergeLwwRecord(local, remote);
  }

  const l = local.value;
  const r = remote.value;

  const localPlanMs = parseIsoTimestamp(l.planUpdatedAt);
  const remotePlanMs = parseIsoTimestamp(r.planUpdatedAt);
  const useLocalPlan = localPlanMs > remotePlanMs;

  const localActualMs = parseIsoTimestamp(l.actual.updatedAt);
  const remoteActualMs = parseIsoTimestamp(r.actual.updatedAt);
  const useLocalActual = localActualMs > remoteActualMs;

  const localOutputMs = parseIsoTimestamp(l.coachOutput?.generatedAt);
  const remoteOutputMs = parseIsoTimestamp(r.coachOutput?.generatedAt);
  const useLocalOutput = Boolean(l.coachOutput) && localOutputMs > remoteOutputMs;

  const localPromptMs = parseIsoTimestamp(l.diagnosticPrompt?.createdAt);
  const remotePromptMs = parseIsoTimestamp(r.diagnosticPrompt?.createdAt);
  const useLocalPrompt =
    Boolean(l.diagnosticPrompt) && localPromptMs > remotePromptMs;

  const winningPlanSource = useLocalPlan ? l : r;
  const winningActualSource = useLocalActual ? l : r;
  const winningOutput = useLocalOutput ? l.coachOutput : r.coachOutput ?? l.coachOutput;
  const winningPrompt = useLocalPrompt
    ? l.diagnosticPrompt
    : r.diagnosticPrompt ?? l.diagnosticPrompt;

  // 将获胜的 actual.boxResults 对齐到获胜的 planBoxes，避免新增/调整盒子后丢失勾选状态
  const actualMap = new Map<string, CoachBoxActual>();
  const secondaryActual = useLocalActual ? r.actual : l.actual;
  for (const item of secondaryActual.boxResults) {
    actualMap.set(item.boxId, item);
  }
  for (const item of winningActualSource.actual.boxResults) {
    actualMap.set(item.boxId, item);
  }
  const reconciledBoxResults: CoachBoxActual[] = winningPlanSource.planBoxes.map(
    (box) => actualMap.get(box.id) ?? { boxId: box.id, status: 'pending' }
  );

  const mergedUpdatedAt = maxIso(
    maxIso(
      maxIso(winningPlanSource.planUpdatedAt, winningActualSource.actual.updatedAt),
      winningOutput?.generatedAt
    ),
    winningPrompt?.createdAt
  );

  const merged: CoachJournalRecord = {
    date: winningPlanSource.date,
    weekdayLabel: winningPlanSource.weekdayLabel,
    tier: winningPlanSource.tier,
    bottleneckSnapshot: winningPlanSource.bottleneckSnapshot,
    planBoxes: winningPlanSource.planBoxes,
    elasticSlots: winningPlanSource.elasticSlots,
    planUpdatedAt: winningPlanSource.planUpdatedAt,
    actual: {
      ...winningActualSource.actual,
      boxResults: reconciledBoxResults,
      plannedMinutes: winningPlanSource.planBoxes.reduce(
        (sum, b) => sum + b.durationMinutes,
        0
      )
    },
    coachOutput: winningOutput,
    ...(winningPrompt ? { diagnosticPrompt: winningPrompt } : {}),
    updatedAt: mergedUpdatedAt
  };

  const allLocal =
    useLocalPlan &&
    useLocalActual &&
    (!r.coachOutput || useLocalOutput) &&
    (!r.diagnosticPrompt || useLocalPrompt);
  const allRemote =
    !useLocalPlan && !useLocalActual && !useLocalOutput && !useLocalPrompt;

  if (allRemote) {
    return {
      winner: 'remote',
      value: merged,
      deleted: false,
      updatedAt: mergedUpdatedAt,
      needsPushBack: false
    };
  }

  return {
    winner: allLocal ? 'local' : 'merged',
    value: merged,
    deleted: false,
    updatedAt: mergedUpdatedAt,
    needsPushBack: true
  };
}

/**
 * 错题教练旁路元数据合并：
 * - 常规编辑字段按 updatedAt LWW
 * - independentPasses 单调递增保护（取最大值，防止离线旧端把已验证通过的闭卷实证回退）
 */
export function mergeMistakeCoachMetaRecord(
  local: SyncableRecord<MistakeCoachMeta> | null,
  remote: SyncableRecord<MistakeCoachMeta>
): SyncMergeOutcome<MistakeCoachMeta> {
  if (!local || local.deleted || !local.value || remote.deleted || !remote.value) {
    return mergeLwwRecord(local, remote);
  }

  const l = local.value;
  const r = remote.value;
  const localNewer = parseIsoTimestamp(l.updatedAt) > parseIsoTimestamp(r.updatedAt);
  const base = localNewer ? l : r;
  const other = localNewer ? r : l;

  const maxPasses = Math.max(l.independentPasses, r.independentPasses);
  const mergedUpdatedAt = maxIso(l.updatedAt, r.updatedAt);

  // 若另一端有更高的独立实证次数或更新的尝试日期，则做字段融合并标记需回推
  const otherHasMorePasses = maxPasses > base.independentPasses;
  const otherHasNewerAttempt =
    Boolean(other.lastAttemptDate) &&
    (!base.lastAttemptDate || other.lastAttemptDate! > base.lastAttemptDate);

  if (!otherHasMorePasses && !otherHasNewerAttempt) {
    return {
      winner: localNewer ? 'local' : 'remote',
      value: base,
      deleted: false,
      updatedAt: base.updatedAt,
      needsPushBack: localNewer
    };
  }

  const merged: MistakeCoachMeta = {
    ...base,
    independentPasses: maxPasses,
    scheduleDone: otherHasNewerAttempt ? other.scheduleDone : base.scheduleDone,
    dueDate: otherHasNewerAttempt ? other.dueDate : base.dueDate,
    lastAttemptDate: otherHasNewerAttempt
      ? other.lastAttemptDate
      : base.lastAttemptDate,
    lastAttemptMode: otherHasNewerAttempt
      ? other.lastAttemptMode
      : base.lastAttemptMode,
    updatedAt: mergedUpdatedAt
  };

  return {
    winner: 'merged',
    value: merged,
    deleted: false,
    updatedAt: mergedUpdatedAt,
    needsPushBack: true
  };
}

/**
 * 抽认卡合并：SM-2 复习进度按 lastReviewedAt 取较新端，卡片正反面内容按 updatedAt 取较新端
 */
export function mergeFlashcardRecord(
  local: SyncableRecord<FlashcardItem> | null,
  remote: SyncableRecord<FlashcardItem>
): SyncMergeOutcome<FlashcardItem> {
  if (!local || local.deleted || !local.value || remote.deleted || !remote.value) {
    return mergeLwwRecord(local, remote);
  }

  const l = local.value;
  const r = remote.value;

  const localContentNewer =
    parseIsoTimestamp(l.updatedAt) > parseIsoTimestamp(r.updatedAt);
  const localReviewNewer =
    parseIsoTimestamp(l.lastReviewedAt) > parseIsoTimestamp(r.lastReviewedAt);
  const remoteReviewNewer =
    parseIsoTimestamp(r.lastReviewedAt) > parseIsoTimestamp(l.lastReviewedAt);

  const contentSrc = localContentNewer ? l : r;
  const reviewSrc = localReviewNewer
    ? l
    : remoteReviewNewer
      ? r
      : contentSrc;

  const mergedUpdatedAt = maxIso(l.updatedAt, r.updatedAt);
  const merged: FlashcardItem = {
    ...contentSrc,
    intervalDays: reviewSrc.intervalDays,
    repetitions: reviewSrc.repetitions,
    easeFactor: reviewSrc.easeFactor,
    dueAt: reviewSrc.dueAt,
    lastReviewedAt: reviewSrc.lastReviewedAt,
    updatedAt: mergedUpdatedAt
  };

  const exactRemote = !localContentNewer && !localReviewNewer;
  if (exactRemote) {
    return {
      winner: 'remote',
      value: merged,
      deleted: false,
      updatedAt: mergedUpdatedAt,
      needsPushBack: false
    };
  }

  const exactLocal = localContentNewer && !remoteReviewNewer;
  return {
    winner: exactLocal ? 'local' : 'merged',
    value: merged,
    deleted: false,
    updatedAt: mergedUpdatedAt,
    needsPushBack: true
  };
}

/**
 * 解题会话合并：消息列表按 message.id 去重并集（按时间保序），元数据（标题/学科/归档）按 updatedAt LWW
 * 解决「手机追问一句 + PC 归档或重命名」导致消息丢失的问题
 */
export function mergeSessionRecord(
  local: SyncableRecord<ChatSession> | null,
  remote: SyncableRecord<ChatSession>
): SyncMergeOutcome<ChatSession> {
  if (!local || local.deleted || !local.value || remote.deleted || !remote.value) {
    return mergeLwwRecord(local, remote);
  }

  const l = local.value;
  const r = remote.value;

  const localMetaNewer =
    parseIsoTimestamp(l.updatedAt) > parseIsoTimestamp(r.updatedAt);
  const metaSrc = localMetaNewer ? l : r;

  const msgMap = new Map<string, StoredChatMessage>();
  for (const msg of r.messages) {
    msgMap.set(msg.id, msg);
  }
  let localAddedOrChanged = false;
  for (const msg of l.messages) {
    const existing = msgMap.get(msg.id);
    if (!existing) {
      msgMap.set(msg.id, msg);
      localAddedOrChanged = true;
    } else if (
      msg.text.length > existing.text.length &&
      parseIsoTimestamp(msg.createdAt) >= parseIsoTimestamp(existing.createdAt)
    ) {
      msgMap.set(msg.id, msg);
      localAddedOrChanged = true;
    }
  }

  const mergedMessages = Array.from(msgMap.values()).sort((a, b) => {
    const dt = parseIsoTimestamp(a.createdAt) - parseIsoTimestamp(b.createdAt);
    return dt !== 0 ? dt : a.id.localeCompare(b.id);
  });

  const mergedUpdatedAt = maxIso(l.updatedAt, r.updatedAt);
  const merged: ChatSession = {
    ...metaSrc,
    messages: mergedMessages,
    updatedAt: mergedUpdatedAt
  };

  const remoteHadAll = !localMetaNewer && !localAddedOrChanged;
  if (remoteHadAll) {
    return {
      winner: 'remote',
      value: merged,
      deleted: false,
      updatedAt: mergedUpdatedAt,
      needsPushBack: false
    };
  }

  const localHadAll =
    localMetaNewer && mergedMessages.length === l.messages.length;
  return {
    winner: localHadAll ? 'local' : 'merged',
    value: merged,
    deleted: false,
    updatedAt: mergedUpdatedAt,
    needsPushBack: true
  };
}

/**
 * 压实本地脏队列：同一 domain + recordId 只保留最新一条变更或删除墓碑
 */
export function compactDirtyQueue(
  entries: ReadonlyArray<SyncDirtyEntry>
): SyncDirtyEntry[] {
  const map = new Map<string, SyncDirtyEntry>();
  for (const entry of entries) {
    const key = `${entry.domain}:${entry.recordId}`;
    const prev = map.get(key);
    if (
      !prev ||
      parseIsoTimestamp(entry.updatedAt) >= parseIsoTimestamp(prev.updatedAt)
    ) {
      map.set(key, entry);
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => parseIsoTimestamp(a.updatedAt) - parseIsoTimestamp(b.updatedAt)
  );
}

/**
 * 判定每日教练 Journal 是否仍为空白默认态（无人工勾选、无晚间汇报、无诊断记录）
 * - 用于新设备首次配对防反冲：避免空白手机刚打开自动生成的今日骨架覆盖电脑端已有实际数据
 */
export function isFreshDefaultCoachJournal(
  journal: CoachJournalRecord | null | undefined
): boolean {
  if (!journal) return true;
  if (journal.coachOutput) return false;
  if (journal.diagnosticPrompt) return false;
  if (journal.actual.submitted) return false;
  if (journal.actual.stuckPoint.trim()) return false;
  if (journal.actual.highPressureFallback) return false;
  if (journal.actual.boxResults.some((b) => b.status !== 'pending')) return false;
  if (
    journal.actual.diagnostics.some(
      (d) => d.score !== null || d.mode !== 'not_done'
    )
  ) {
    return false;
  }
  return true;
}

/**
 * 判定教练状态是否仍为未编辑的初始默认态（无考试、无打卡、所有课程游标为 0）
 */
export function isFreshDefaultCoachState(
  state: CoachState | null | undefined
): boolean {
  if (!state) return true;
  if (state.exams.length > 0) return false;
  if (state.streak.days > 0 || state.streak.lastDay !== null) return false;
  if (state.buffer.usedThisWeek || state.buffer.unusedStreak > 0) return false;
  if (Object.values(state.courses).some((c) => c.cursor > 0 || c.backlog)) {
    return false;
  }
  return true;
}

/**
 * 「本周教练 Wxx」周线程消息合并：按 message.id 去重并集（按时间保序，裁剪至最近 60 条）
 * - 保证手机端做诊断与电脑端发晚间汇报并发写入互不覆盖
 */
export function mergePersonalAgentMessagesRecord(
  local: SyncableRecord<PersonalAgentMessage[]> | null,
  remote: SyncableRecord<PersonalAgentMessage[]>
): SyncMergeOutcome<PersonalAgentMessage[]> {
  if (!local || local.deleted || !local.value || remote.deleted || !remote.value) {
    return mergeLwwRecord(local, remote);
  }

  const lMsgs = local.value;
  const rMsgs = remote.value;
  const msgMap = new Map<string, PersonalAgentMessage>();
  for (const msg of rMsgs) {
    msgMap.set(msg.id, msg);
  }

  let localContributed = false;
  for (const msg of lMsgs) {
    const existing = msgMap.get(msg.id);
    if (!existing) {
      msgMap.set(msg.id, msg);
      localContributed = true;
    } else if (
      msg.text.length > existing.text.length &&
      parseIsoTimestamp(msg.createdAt) >= parseIsoTimestamp(existing.createdAt)
    ) {
      msgMap.set(msg.id, msg);
      localContributed = true;
    }
  }

  const merged = Array.from(msgMap.values())
    .sort((a, b) => {
      const dt = parseIsoTimestamp(a.createdAt) - parseIsoTimestamp(b.createdAt);
      return dt !== 0 ? dt : a.id.localeCompare(b.id);
    })
    .slice(-60);

  const mergedUpdatedAt = maxIso(local.updatedAt, remote.updatedAt);

  if (!localContributed) {
    return {
      winner: 'remote',
      value: merged,
      deleted: false,
      updatedAt: mergedUpdatedAt,
      needsPushBack: false
    };
  }

  const localHadAll = merged.length === lMsgs.length && rMsgs.every((rm) => lMsgs.some((lm) => lm.id === rm.id));
  return {
    winner: localHadAll ? 'local' : 'merged',
    value: merged,
    deleted: false,
    updatedAt: mergedUpdatedAt,
    needsPushBack: true
  };
}
