/**
 * 确定性周审计计算器、反自我欺骗规则引擎与错题回炉自动排期器
 * - 纯函数、零 DOM 依赖、零模型 Token 消耗
 * - 把 COACH.md §五的软约定变成确定性代码护栏
 */

import type {
  CoachAttemptMode,
  CoachJournalRecord,
  CoachScheduleConfig,
  CoachState,
  CoachWeaknessEntry,
  MistakeCoachMeta,
  WeeklyAuditSummary,
  WeeklyAuditWarning
} from '../../types/coach';
import { addDaysToDateKey } from '../db/studyPlanRepo';
import { getCoachWeekday } from './boxScheduler';

export const WEEKLY_TARGETS = {
  completionRate: 0.75,
  diagIndependentRate: 0.7,
  reviewRate: 0.8
} as const;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * 计算一周（startDate..endDate）三项硬指标并触发防自我欺骗警示
 */
export function computeWeeklyAuditSummary(params: {
  weekCode: string;
  startDate: string;
  endDate: string;
  journals: ReadonlyArray<CoachJournalRecord>;
  mistakeMetas: ReadonlyArray<MistakeCoachMeta>;
  nowIso?: string;
}): WeeklyAuditSummary {
  const {
    weekCode,
    startDate,
    endDate,
    journals,
    mistakeMetas,
    nowIso = new Date().toISOString()
  } = params;

  const weekJournals = journals
    .filter((j) => j.date >= startDate && j.date <= endDate)
    .sort((a, b) => a.date.localeCompare(b.date));

  let boxesPlanned = 0;
  let boxesDone = 0;

  let diagIndependentScore = 0;
  let diagIndependentMax = 0;
  let diagRawScore = 0;
  let diagRawMax = 0;
  let oralOnlyCount = 0;

  let currentPerfectStreak = 0;
  let maxPerfectStreak = 0;

  for (const j of weekJournals) {
    boxesPlanned += j.planBoxes.length;
    if (j.actual.submitted) {
      for (const box of j.planBoxes) {
        const res = j.actual.boxResults.find((r) => r.boxId === box.id);
        if (res?.status === 'done') {
          boxesDone += 1;
        }
      }
    }

    // 诊断题得分统计：区分严格独立（仅 independent 计入分子）与原始卷面
    let dayIndepScore = 0;
    let dayIndepMax = 0;
    let dayHasSubmittedDiag = false;

    for (const d of j.actual.diagnostics) {
      if (d.mode === 'self_reported') {
        oralOnlyCount += 1;
      }
      if (d.score === null) continue;
      dayHasSubmittedDiag = true;
      const clampedScore = Math.max(0, Math.min(d.maxScore, d.score));
      diagRawScore += clampedScore;
      diagRawMax += d.maxScore;

      diagIndependentMax += d.maxScore;
      dayIndepMax += d.maxScore;
      if (d.mode === 'independent') {
        diagIndependentScore += clampedScore;
        dayIndepScore += clampedScore;
      }
    }

    if (dayHasSubmittedDiag && dayIndepMax > 0 && dayIndepScore === dayIndepMax) {
      currentPerfectStreak += 1;
      if (currentPerfectStreak > maxPerfectStreak) {
        maxPerfectStreak = currentPerfectStreak;
      }
    } else if (dayHasSubmittedDiag) {
      currentPerfectStreak = 0;
    }
  }

  // 到期错题回炉率：统计 dueDate <= endDate 且（本周已清或当前仍到期未清）的错题
  const dueInOrBeforeWeek = mistakeMetas.filter(
    (m) =>
      Boolean(m.dueDate) &&
      m.dueDate <= endDate &&
      (!m.scheduleDone ||
        (Boolean(m.lastAttemptDate) &&
          m.lastAttemptDate! >= startDate &&
          m.lastAttemptDate! <= endDate) ||
        (m.dueDate >= startDate && m.dueDate <= endDate))
  );
  const reviewDueCount = dueInOrBeforeWeek.length;
  const reviewDoneCount = dueInOrBeforeWeek.filter((m) => m.scheduleDone).length;

  const completionRate =
    boxesPlanned > 0 ? round2(boxesDone / boxesPlanned) : null;
  const diagIndependentRate =
    diagIndependentMax > 0
      ? round2(diagIndependentScore / diagIndependentMax)
      : null;
  const diagRawRate =
    diagRawMax > 0 ? round2(diagRawScore / diagRawMax) : null;
  const reviewRate =
    reviewDueCount > 0 ? round2(reviewDoneCount / reviewDueCount) : null;

  const completionMet =
    completionRate === null || completionRate >= WEEKLY_TARGETS.completionRate;
  const diagMet =
    diagIndependentRate === null ||
    diagIndependentRate >= WEEKLY_TARGETS.diagIndependentRate;
  const reviewMet =
    reviewRate === null || reviewRate >= WEEKLY_TARGETS.reviewRate;

  const warnings: WeeklyAuditWarning[] = [];

  if (maxPerfectStreak >= 2) {
    warnings.push({
      code: 'consecutive_100_too_easy',
      message: `连续 ${maxPerfectStreak} 天诊断题闭卷 100%，按口径判「题偏简单」，拉长间隔且本周不升档`
    });
  }

  if (
    completionRate !== null &&
    completionRate >= WEEKLY_TARGETS.completionRate &&
    diagIndependentRate !== null &&
    diagIndependentRate < WEEKLY_TARGETS.diagIndependentRate
  ) {
    warnings.push({
      code: 'false_mastery',
      message: `盒完成率达标（${completionRate}）但严格独立诊断率偏低（${diagIndependentRate}），判「虚假掌握」，严禁升档`
    });
  }

  if (oralOnlyCount > 0) {
    warnings.push({
      code: 'oral_only_not_evidence',
      message: `本周存在 ${oralOnlyCount} 次口述未验记录，不构成掌握证据，弱点状态保持不变`
    });
  }

  if (completionRate !== null && completionRate < WEEKLY_TARGETS.completionRate) {
    warnings.push({
      code: 'low_completion',
      message: `本周完成率 ${completionRate} 低于目标 ${WEEKLY_TARGETS.completionRate}，需检查盒负荷或卡点`
    });
  }

  if (reviewRate !== null && reviewRate < WEEKLY_TARGETS.reviewRate) {
    warnings.push({
      code: 'low_review_rate',
      message: `本周错题回炉率 ${reviewRate} 低于目标 ${WEEKLY_TARGETS.reviewRate}，优先清理到期错题`
    });
  }

  if (reviewDueCount >= 3 && reviewRate === 1) {
    warnings.push({
      code: 'review_all_pass_extend_interval',
      message: '本周到期回炉全部通过，按口径应拉长回炉间隔而非缩短'
    });
  }

  let recommendedTierAction: WeeklyAuditSummary['recommendedTierAction'] = 'hold';
  const hasTooEasy = warnings.some((w) => w.code === 'consecutive_100_too_easy');
  const hasFalseMastery = warnings.some((w) => w.code === 'false_mastery');
  const hasAllPassReview = warnings.some(
    (w) => w.code === 'review_all_pass_extend_interval'
  );

  if (hasFalseMastery) {
    recommendedTierAction = 'hold';
  } else if (hasTooEasy || hasAllPassReview) {
    recommendedTierAction = 'extend_interval';
  } else if (
    completionRate !== null &&
    completionRate < 0.55 &&
    reviewRate !== null &&
    reviewRate < 0.6
  ) {
    recommendedTierAction = 'step_down';
  } else if (
    completionMet &&
    diagMet &&
    reviewMet &&
    completionRate !== null &&
    diagIndependentRate !== null &&
    oralOnlyCount === 0
  ) {
    recommendedTierAction = 'probe_up';
  }

  return {
    weekCode,
    startDate,
    endDate,
    boxesPlanned,
    boxesDone,
    completionRate,
    completionMet,
    diagIndependentScore,
    diagIndependentMax,
    diagIndependentRate,
    diagRawScore,
    diagRawMax,
    diagRawRate,
    diagMet,
    reviewDueCount,
    reviewDoneCount,
    reviewRate,
    reviewMet,
    consecutivePerfectDiagDays: maxPerfectStreak,
    oralOnlyCount,
    warnings,
    recommendedTierAction,
    computedAt: nowIso
  };
}

/**
 * 记录单条错题的一次尝试结果（强制落实「排期完成 ≠ 掌握证据」硬纪律）
 * - 只有 closed-book independent 通过才会推进 independentPasses 与标 scheduleDone
 * - self_reported（口述通过）仅允许标 scheduleDone（不再重排），绝不增加 independentPasses
 * - with_notes / not_done 绝不标 scheduleDone，并自动顺延到下一个未满上限的回炉日
 */
export function applyMistakeReviewOutcome(params: {
  meta: MistakeCoachMeta;
  mode: CoachAttemptMode;
  attemptDate: string;
  schedule: CoachScheduleConfig;
  allMetas: ReadonlyArray<MistakeCoachMeta>;
  nowIso?: string;
}): MistakeCoachMeta {
  const {
    meta,
    mode,
    attemptDate,
    schedule,
    allMetas,
    nowIso = new Date().toISOString()
  } = params;

  if (mode === 'independent') {
    return {
      ...meta,
      scheduleDone: true,
      independentPasses: meta.independentPasses + 1,
      lastAttemptDate: attemptDate,
      lastAttemptMode: mode,
      updatedAt: nowIso
    };
  }

  if (mode === 'self_reported') {
    // 口述全过只做排期标记，绝不增加独立迁移实证次数
    return {
      ...meta,
      scheduleDone: true,
      lastAttemptDate: attemptDate,
      lastAttemptMode: mode,
      updatedAt: nowIso
    };
  }

  // 翻笔记或未做出：不得标 done，自动顺延到下一个未满每日回炉上限的回炉日
  const nextDue = findNextAvailableReviewDate({
    fromDate: addDaysToDateKey(attemptDate, 2),
    schedule,
    existingMetas: allMetas,
    excludeMistakeId: meta.mistakeId
  });

  return {
    ...meta,
    scheduleDone: false,
    dueDate: nextDue,
    lastAttemptDate: attemptDate,
    lastAttemptMode: mode,
    updatedAt: nowIso
  };
}

/**
 * 根据独立迁移通过次数安全更新弱点档案状态（禁止口述升档）
 * - 独立通过 0 次：保持现状
 * - 独立通过 1 次：blocked/untested -> partial（至少还差第二次验证）
 * - 独立通过 >= 2 次：升级为 passed
 */
export function evaluateWeaknessUpgrade(params: {
  entry: CoachWeaknessEntry;
  mode: CoachAttemptMode;
  evidenceNote: string;
  nowIso?: string;
}): CoachWeaknessEntry {
  const { entry, mode, evidenceNote, nowIso = new Date().toISOString() } = params;
  if (mode !== 'independent') {
    // 严格遵守 COACH.md：非闭卷独立通过一律不升状态，仅保留原状态
    return entry;
  }

  const nextPasses = entry.migrationPasses + 1;
  const nextStatus =
    nextPasses >= 2
      ? 'passed'
      : entry.status === 'passed'
        ? 'passed'
        : 'partial';

  const mergedEvidence = entry.evidence
    ? `${entry.evidence}；${evidenceNote}`
    : evidenceNote;

  return {
    ...entry,
    status: nextStatus,
    migrationPasses: nextPasses,
    evidence: mergedEvidence,
    updatedAt: nowIso
  };
}

/**
 * 自动寻找下一个有「回炉盒」且尚未达到每日回炉上限（dailyReviewLimit，默认 2）的日期
 * - 解决新错题入档或回炉失败顺延时的手工算日期痛点
 */
export function findNextAvailableReviewDate(params: {
  fromDate: string;
  schedule: CoachScheduleConfig;
  existingMetas: ReadonlyArray<MistakeCoachMeta>;
  excludeMistakeId?: string;
  maxLookaheadDays?: number;
}): string {
  const {
    fromDate,
    schedule,
    existingMetas,
    excludeMistakeId,
    maxLookaheadDays = 30
  } = params;

  const limit = Math.max(1, schedule.dailyReviewLimit || 2);
  const countByDate = new Map<string, number>();

  for (const m of existingMetas) {
    if (m.scheduleDone || !m.dueDate) continue;
    if (excludeMistakeId && m.mistakeId === excludeMistakeId) continue;
    countByDate.set(m.dueDate, (countByDate.get(m.dueDate) ?? 0) + 1);
  }

  let fallbackReviewDate: string | null = null;

  for (let offset = 0; offset < maxLookaheadDays; offset += 1) {
    const candidate = addDaysToDateKey(fromDate, offset);
    const hasOverride = Object.prototype.hasOwnProperty.call(
      schedule.dateOverrides,
      candidate
    );
    const slots = hasOverride
      ? schedule.dateOverrides[candidate] ?? []
      : schedule.weeklySlots[getCoachWeekday(candidate)] ?? [];

    const hasReviewBox = slots.some((s) => s.kind === 'review');
    if (!hasReviewBox) continue;

    if (!fallbackReviewDate) {
      fallbackReviewDate = candidate;
    }
    const existingCount = countByDate.get(candidate) ?? 0;
    if (existingCount < limit) {
      return candidate;
    }
  }

  return fallbackReviewDate ?? fromDate;
}

/**
 * 为新错题分配下一个 E0xx 编号（如已有 E023 → 返回 E024）
 */
export function allocateNextMistakeCode(
  metas: ReadonlyArray<Pick<MistakeCoachMeta, 'code'>>
): string {
  let maxNum = 0;
  for (const item of metas) {
    const m = /^E(\d+)$/i.exec(item.code.trim());
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxNum) {
        maxNum = n;
      }
    }
  }
  return `E${String(maxNum + 1).padStart(3, '0')}`;
}

/**
 * 依据周审计结果生成下一周的 CoachState 档位与连续周次更新（不自动违规升档）
 */
export function computeNextTierState(
  state: CoachState,
  audit: WeeklyAuditSummary,
  todayDate: string
): CoachState['tier'] {
  const cur = state.tier;
  if (cur.frozenUntil && todayDate <= cur.frozenUntil) {
    return { ...cur, weeksAtTier: cur.weeksAtTier + 1 };
  }

  if (audit.recommendedTierAction === 'hold' || audit.recommendedTierAction === 'extend_interval') {
    return {
      current: cur.current,
      probe: null,
      frozenUntil: cur.frozenUntil,
      weeksAtTier: cur.weeksAtTier + 1
    };
  }

  if (audit.recommendedTierAction === 'step_down') {
    const nextTier = cur.current === 'A' ? 'B' : 'C';
    return {
      current: nextTier,
      probe: null,
      frozenUntil: null,
      weeksAtTier: nextTier === cur.current ? cur.weeksAtTier + 1 : 1
    };
  }

  // probe_up：保守进入试用，不直接跳档
  if (cur.current === 'C') {
    return { ...cur, probe: 'B', weeksAtTier: cur.weeksAtTier + 1 };
  }
  if (cur.current === 'B') {
    return { ...cur, probe: 'A', weeksAtTier: cur.weeksAtTier + 1 };
  }
  return { ...cur, probe: null, weeksAtTier: cur.weeksAtTier + 1 };
}
