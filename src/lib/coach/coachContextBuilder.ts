/**
 * 确定性教练上下文拼装器与禁读卷过滤器（移植自 D:\seu\90_scripts\context.py）
 * - 零探索成本、零 DOM 依赖：一次性把目标、教练口径、周计划、状态、昨日实际、近期错题与明日骨架拼成干净上下文
 * - 物理拦截考前锁定（禁读）的 RAG 文档与试卷，杜绝模考前答案泄漏
 */

import type {
  CoachBox,
  CoachExamEntry,
  CoachExamLockEntry,
  CoachJournalRecord,
  CoachState,
  CoachWeaknessEntry,
  CoachWeaknessStatus,
  CoachWeekPlan,
  MistakeCoachMeta
} from '../../types/coach';
import type {
  PersonalAgentPageContext,
  StudyPlanData
} from '../../types/personalAgent';
import {
  capSharedMemoryLines,
  formatSharedL0FactLines,
  formatSharedMemoryPromptBlock
} from '../agent/sharedAgentContext';
import { computeDaysUntilDeadline } from '../db/studyPlanRepo';
import { COACH_ANSWER_SEPARATOR } from './boxScheduler';
import {
  filterMistakeCoachMetasWithExamLocks,
  getActiveExamLocks
} from './examLockGuard';

const WEAKNESS_STATUS_LABELS: Record<CoachWeaknessStatus, string> = {
  passed: '✅ 已通',
  partial: '⚠️ 部分',
  blocked: '❌ 未通',
  untested: '⬜ 待验证'
};

function formatExamCountdownLine(
  exams: ReadonlyArray<CoachExamEntry>,
  targetDate: string
): string {
  const upcoming = exams
    .map((ex) => ({
      exam: ex,
      daysLeft: computeDaysUntilDeadline(ex.date, targetDate)
    }))
    .filter((x) => x.daysLeft !== null && x.daysLeft >= 0)
    .sort((a, b) => (a.daysLeft ?? 999) - (b.daysLeft ?? 999));

  if (upcoming.length === 0) return '暂无未考考试记录';

  return upcoming
    .slice(0, 4)
    .map(({ exam, daysLeft }) => {
      const when =
        daysLeft === 0 ? '就在今天' : `剩 ${daysLeft} 天`;
      const parts = [
        `${exam.title} · ${exam.date}（${when}）`,
        exam.mode ? exam.mode : '',
        exam.scope ? `范围 ${exam.scope}` : ''
      ].filter(Boolean);
      return parts.join('｜');
    })
    .join('；');
}

function formatBoxMarkdown(box: CoachBox): string {
  const rows: Array<[string, string]> = [
    ['定位', box.location],
    ['起手', box.starter],
    ['主体', box.body],
    ['验收', box.criteria],
    ['时长', `${box.durationMinutes} min`],
    ['卡住', box.stuckRule]
  ];
  if (box.theme) rows.unshift(['主题', box.theme]);
  if (box.bottleneckAligned) rows.splice(1, 0, ['对齐瓶颈', box.bottleneckAligned]);
  const tableRows = rows.map(([k, v]) => `| ${k} | ${v} |`).join('\n');
  return `### ${box.title}\n\n| 字段 | 内容 |\n|---|---|\n${tableRows}`;
}

function formatActualSummary(journal?: CoachJournalRecord | null): string {
  if (!journal) return '（昨日无学习记录）';
  const { actual, planBoxes } = journal;
  const hasAnyRecordedActual =
    actual.submitted ||
    actual.boxResults.some((r) => r.status !== 'pending') ||
    actual.diagnostics.some((d) => d.score !== null || d.mode !== 'not_done') ||
    Boolean(actual.stuckPoint.trim());
  if (!hasAnyRecordedActual) {
    return '（昨日「实际」尚未提交；按教练纪律不审空表，请先补填昨日完成情况）';
  }

  const lines: string[] = [];
  if (actual.highPressureFallback) {
    lines.push('- 模式：高压日 / 考试日保底模式');
  }
  planBoxes.forEach((box, i) => {
    const res = actual.boxResults.find((r) => r.boxId === box.id);
    const badge =
      res?.status === 'done'
        ? '✅ 完成'
        : res?.status === 'failed'
          ? '❌ 未完成'
          : res?.status === 'skipped'
            ? '⏭ 跳过'
            : '⬜ 未报';
    const note = res?.note ? `（${res.note}）` : '';
    lines.push(`- 盒${i + 1}（${box.kindLabel}${box.subjectName ? `·${box.subjectName}` : ''}）：${badge}${note}`);
  });

  const diagParts = actual.diagnostics.map((d) => {
    const modeLabel =
      d.mode === 'independent'
        ? '闭卷独立'
        : d.mode === 'with_notes'
          ? '翻笔记'
          : d.mode === 'self_reported'
            ? '口述未验'
            : '未做';
    const scoreText = d.score === null ? '未填' : `${d.score}/${d.maxScore}`;
    return `题${d.index} ${scoreText}（${modeLabel}）`;
  });
  lines.push(`- 诊断题：${diagParts.join('，')}`);
  lines.push(`- 卡点：${actual.stuckPoint.trim() || '无'}`);
  if (actual.actualMinutes !== undefined || actual.plannedMinutes !== undefined) {
    lines.push(
      `- 时长偏差：实际 ${actual.actualMinutes ?? '未填'} min / 预计 ${actual.plannedMinutes ?? '未填'} min`
    );
  }
  return lines.join('\n');
}

export interface BuildCoachContextParams {
  /** 今日日期 YYYY-MM-DD（用于禁读锁生效判定，缺省时回退 targetDate 以兼容纯单测） */
  todayKey?: string;
  /** 次日计划目标日期 YYYY-MM-DD */
  targetDate: string;
  /** 当日（昨日）已填实际的 Journal */
  todayJournal?: CoachJournalRecord | null;
  /** 次日排期骨架 Journal */
  tomorrowJournal: CoachJournalRecord;
  state: CoachState;
  weekPlan: CoachWeekPlan;
  mistakeMetas: ReadonlyArray<MistakeCoachMeta>;
  weaknesses: ReadonlyArray<CoachWeaknessEntry>;
  examLocks: ReadonlyArray<CoachExamLockEntry>;
  /** 高压日/考试日保底模式：仅输出次日简述 + 1 道核心无钩子诊断题 */
  highPressureMode?: boolean;
  /** 最近错题截取条数（默认 20） */
  recentMistakeLimit?: number;
  /** 共享事实约束：用户专属排程习惯（仅注入客观约束，不注入日常轨人设/称呼） */
  customHabits?: string;
  /** 共享 L0 应用快照（紧凑输出） */
  pageContext?: PersonalAgentPageContext;
  /** 共享 DDL 与今日待办数据（紧凑输出） */
  studyPlan?: StudyPlanData;
  /** 当前时间戳（可选，用于精确本地时间展示） */
  now?: Date;
  /** 完全权限模式标记（供工具执行口径保持一致） */
  fullAutoMode?: boolean;
  /** 经考前禁读锁脱敏后的相关长期记忆行（上限 5 条 / 600 字） */
  recalledMemoryLines?: ReadonlyArray<string>;
  /** 本周教练线程早期对话滚动压缩摘要 */
  contextSummary?: string;
}

/**
 * 拼装确定性教练上下文（供 PersonalAgent「本周教练」线程注入）
 * - 语气严格保持严肃、克制、重证据，绝不混入日常轨自定义人设或闲聊称呼
 */
export function buildCoachContextPrompt(params: BuildCoachContextParams): string {
  const {
    todayKey,
    targetDate,
    todayJournal,
    tomorrowJournal,
    state,
    weekPlan,
    mistakeMetas,
    weaknesses,
    examLocks,
    highPressureMode = false,
    recentMistakeLimit = 20,
    customHabits,
    pageContext,
    studyPlan,
    now,
    fullAutoMode = false,
    recalledMemoryLines,
    contextSummary
  } = params;

  const lockReferenceDate = todayKey ?? targetDate;
  const activeLocks = getActiveExamLocks(examLocks, lockReferenceDate);

  const goalsBlock =
    state.goals.length > 0
      ? state.goals
          .map((g) => `- **${g.id}**：${g.label}（判定：${g.criterion}）`)
          .join('\n')
      : '- 未设置长期目标';

  const coursesBlock = Object.values(state.courses)
    .map(
      (c) =>
        `- ${c.name}：${c.ch}（游标 ${c.cursor}${c.backlog ? '，补覆盖' : ''}）${
          c.focus ? `｜聚焦：${c.focus}` : ''
        }${c.note ? `｜备注：${c.note}` : ''}`
    )
    .join('\n');

  const weaknessBlock =
    weaknesses.length > 0
      ? weaknesses
          .map(
            (w) =>
              `| ${w.domain} | ${WEAKNESS_STATUS_LABELS[w.status]} | ${w.evidence || '—'} |`
          )
          .join('\n')
      : '| 暂无弱点记录 | — | — |';

  const { unlocked: unlockedErrors } = filterMistakeCoachMetasWithExamLocks(
    mistakeMetas,
    activeLocks
  );
  const sortedErrors = [...unlockedErrors]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, recentMistakeLimit);

  const errorBlock =
    sortedErrors.length > 0
      ? sortedErrors
          .map(
            (e) =>
              `- ${e.code} | ${e.title} | ${e.errType}${
                e.kind === 'efficiency' ? '·低效题' : ''
              } | 来源 ${e.source || '未标'} | due ${e.dueDate || '未排'} | ${
                e.scheduleDone ? '排期已清' : '待回炉'
              }（独立通过 ${e.independentPasses} 次）`
          )
          .join('\n')
      : '（错题本为空）';

  const lockWarningBlock =
    activeLocks.length > 0
      ? activeLocks
          .map(
            (l) =>
              `- 禁读：${l.label}（${l.reason || '考前防剧透锁定'}${
                l.unlockAfterDate ? `，${l.unlockAfterDate} 后可解锁` : ''
              }）`
          )
          .join('\n')
      : '- 当前无考前禁读锁定卷';

  const tomorrowBoxesBlock =
    tomorrowJournal.planBoxes.length > 0
      ? tomorrowJournal.planBoxes.map(formatBoxMarkdown).join('\n\n')
      : '明日不排学习盒（考试 / 外事日），仅保留晚间复盘。';

  const cutsBlock =
    weekPlan.cuts.length > 0
      ? weekPlan.cuts.map((c) => `- ${c}`).join('\n')
      : '- 暂无明确取舍条目';

  const notDoingBlock =
    weekPlan.notDoing.length > 0
      ? weekPlan.notDoing.map((n) => `- ${n}`).join('\n')
      : '- 无';

  const taskInstruction = highPressureMode
    ? `【高压日 / 考试日保底模式】
不做完整审稿。第一行必须是 \`【${targetDate}计划】\`，仅输出次日简述、1 道核心无钩子诊断题，以及 \`${COACH_ANSWER_SEPARATOR}\` 后的答案与评分标准。严禁 JSON、严禁情绪鼓励、严禁复述题干。`
    : `**第一行必须是 \`【${targetDate}计划】\`。严格照抄以下骨架，只替换「…」，不要改结构：**

\`\`\`
【${targetDate}计划】

- 盒1（时段｜科目）：一句话简述定位、起手与核心动作
- 盒2（时段｜科目）：一句话简述定位、起手与核心动作（若无盒2则不写）

【砍】

盒N —— ≤20 字理由（或：不砍）

【判据】

盒N：原文「…」
→ 改成：「…」（或：无）

【诊断题】闭卷 10 分钟

1. 题面
2. 题面

【归因】

E00X → 概念 / 步骤 / 粗心 / 审题
动作：…

${COACH_ANSWER_SEPARATOR}

1. - 答案：…
   - 评分：…

2. - 答案：…
   - 评分：…
\`\`\`

硬性约束：
- 各方括号段落之间必须空一行；题目、答案、评分标准分行用列表输出。
- 所有数学公式一律使用标准 LaTeX（行内 \`$...$\`，分式/积分/根号/矩阵/长等式独占 \`$$...$$\`），严禁 \`√\`、\`²\` 等纯文本拼接。
- **严禁输出 JSON**（含 review / quiz / diagnosis 等字段），出现即判定失败。
- 诊断题只许改写教材例题或未锁定往年真题，必须「无钩子」（不复用昨晚解法路径）；严禁改盒数、降验收标准、凭空造题、情绪鼓励、复述题干或写「我认为」。`;

  const trimmedHabits = customHabits?.trim().slice(0, 400);
  const habitsLine = trimmedHabits
    ? `\n- 用户专属排程约束：${trimmedHabits}`
    : '';

  const sharedL0Block =
    pageContext || studyPlan
      ? `\n\n## 附、应用 L0 事实快照\n${formatSharedL0FactLines({
          pageContext,
          studyPlan,
          todayKey: lockReferenceDate,
          now,
          fullAutoMode,
          compactForCoach: true
        })}`
      : '';

  const cappedMemories = recalledMemoryLines
    ? capSharedMemoryLines(recalledMemoryLines, {
        excludeSubstrings: weaknesses.map((w) => w.domain)
      })
    : [];
  const sharedMemoryText = formatSharedMemoryPromptBlock(
    cappedMemories,
    '## 附、相关长期记忆（已过考前禁读锁脱敏）'
  );
  const sharedMemoryBlock = sharedMemoryText ? `\n\n${sharedMemoryText}` : '';

  const trimmedSummary = contextSummary?.trim();
  const summaryBlock = trimmedSummary
    ? `\n\n[本周教练早期对话备忘摘要（已自动压缩，事实数据以上方实时上下文为准）]\n${trimmedSummary}`
    : '';

  return `# 每日教练上下文（目标日：${targetDate} 周${tomorrowJournal.weekdayLabel}）

## 一、方向与硬约束（不可违背）
${goalsBlock}
- 模型只做三件事：**审稿、出题、归因**。
- 判定纪律：口述「已完成/全对」不构成掌握证据；翻笔记按未独立计；未逐条闭卷独立通过前不得标排期完成；连续两次 100% 判「题偏简单，拉长间隔不升档」；高完成低诊断判「虚假掌握」。
- 工具协同：核对公式/积分/行列式答案优先调用 \`verify_math_numerically\` 防心算误差；调整今日学习盒、高压保底模式、课表/考试倒计时、游标或发起周日滚周优先调用 \`manage_coach_workspace\`；诊断题翻笔记/未做可顺手调用 \`manage_mistakes_and_guide(add, scheduleCoachReview: true)\` 排入回炉队列；严禁绕过或修改 \`exam_locks\` 禁读锁。${habitsLine}

## 二、本周计划（${weekPlan.weekCode}｜${weekPlan.startDate}～${weekPlan.endDate}）
- **本周唯一瓶颈**：${weekPlan.bottleneck || '未填写'}
- **本周取舍（砍掉什么）**：
${cutsBlock}
- **本周不做**：
${notDoingBlock}

## 三、当前状态与课程游标
- 近期考试：${formatExamCountdownLine(state.exams, targetDate)}
- 档位：${state.tier.current}（试用：${state.tier.probe ?? '无'}，冷冻至：${state.tier.frozenUntil ?? '无'}，停留 ${state.tier.weeksAtTier} 周）
- 时间系数：${state.timeFactor}｜连续打卡：${state.streak.days} 天｜缓冲块：本周${state.buffer.usedThisWeek ? '已用' : '未用'}
- 课程游标：
${coursesBlock || '- 暂无课程游标'}

## 四、弱点档案
| 领域 | 状态 | 证据 |
|---|---|---|
${weaknessBlock}

## 五、考前禁读锁（严禁引用或读取）
${lockWarningBlock}

## 六、昨日实际（${todayJournal?.date ?? '未提供'}）
${formatActualSummary(todayJournal)}

## 七、最近 ${sortedErrors.length} 条错题
${errorBlock}

## 八、明日骨架（${targetDate} 周${tomorrowJournal.weekdayLabel}）
${tomorrowBoxesBlock}${sharedL0Block}${sharedMemoryBlock}

## 九、你的任务
${taskInstruction}${summaryBlock}`;
}

/**
 * 纯函数：生成「零打字晚间汇报」预填草稿，自动汇总今日已勾/未勾学习盒与回炉进度
 */
export function buildEveningReportDraft(params: {
  todayKey: string;
  todayJournal: CoachJournalRecord | null;
  dueReviewCount: number;
  highPressureMode?: boolean;
}): string {
  const {
    todayKey,
    todayJournal,
    dueReviewCount,
    highPressureMode = false
  } = params;

  const lines: string[] = [`【今日汇报 ${todayKey}】`];
  if (highPressureMode) {
    lines.push('- 模式：高压日 / 考试日保底模式');
  }

  const boxes = todayJournal?.planBoxes ?? [];
  if (boxes.length === 0) {
    lines.push('- 今日学习盒：无排课（休整/考试日）');
  } else {
    boxes.forEach((box, idx) => {
      const res = todayJournal?.actual.boxResults.find(
        (r) => r.boxId === box.id
      );
      const statusText =
        res?.status === 'done'
          ? '✅ 已完成'
          : res?.status === 'skipped'
            ? '⏭ 已跳过'
            : res?.status === 'failed'
              ? '❌ 未完成'
              : '⬜ 未勾完成';
      const label = box.subjectName
        ? `${box.kindLabel}·${box.subjectName}`
        : box.kindLabel;
      lines.push(`- 盒${idx + 1}（${box.start}-${box.end} ${label}）：${statusText}`);
    });
  }

  lines.push(
    dueReviewCount > 0
      ? `- 错题回炉：仍有 ${dueReviewCount} 道到期未清`
      : '- 错题回炉：今日到期已清零'
  );

  if (todayJournal?.actual.stuckPoint?.trim()) {
    lines.push(`- 今日卡点：${todayJournal.actual.stuckPoint.trim()}`);
  } else {
    lines.push('- 卡点 / 精力备注：（可补充 1 句，直接回车发送）');
  }

  lines.push(
    '请基于最新教练上下文审稿今日实际、给出归因，并输出明日计划与闭卷 10 分钟诊断题。'
  );
  return lines.join('\n');
}

const COMPACT_INLINE_LATEX_SYMBOLS: ReadonlyArray<[RegExp, string]> = [
  [/\\Gamma(?![a-zA-Z])/g, 'Γ'],
  [/\\Delta(?![a-zA-Z])/g, 'Δ'],
  [/\\Sigma(?![a-zA-Z])/g, 'Σ'],
  [/\\Pi(?![a-zA-Z])/g, 'Π'],
  [/\\Lambda(?![a-zA-Z])/g, 'Λ'],
  [/\\Omega(?![a-zA-Z])/g, 'Ω'],
  [/\\alpha(?![a-zA-Z])/g, 'α'],
  [/\\beta(?![a-zA-Z])/g, 'β'],
  [/\\gamma(?![a-zA-Z])/g, 'γ'],
  [/\\delta(?![a-zA-Z])/g, 'δ'],
  [/\\(?:var)?epsilon(?![a-zA-Z])/g, 'ε'],
  [/\\lambda(?![a-zA-Z])/g, 'λ'],
  [/\\mu(?![a-zA-Z])/g, 'μ'],
  [/\\pi(?![a-zA-Z])/g, 'π'],
  [/\\sigma(?![a-zA-Z])/g, 'σ'],
  [/\\theta(?![a-zA-Z])/g, 'θ'],
  [/\\(?:var)?phi(?![a-zA-Z])/g, 'φ'],
  [/\\omega(?![a-zA-Z])/g, 'ω'],
  [/\\infty(?![a-zA-Z])/g, '∞'],
  [/\\leq?(?![a-zA-Z])/g, '≤'],
  [/\\geq?(?![a-zA-Z])/g, '≥'],
  [/\\neq(?![a-zA-Z])/g, '≠'],
  [/\\(?:to|rightarrow)(?![a-zA-Z])/g, '→'],
  [/\\times(?![a-zA-Z])/g, '×'],
  [/\\cdot(?![a-zA-Z])/g, '·'],
  [/\\pm(?![a-zA-Z])/g, '±']
];

/**
 * 清理教练侧栏紧凑卡片中的行内 Markdown 符号与常见 LaTeX 希腊字母，
 * 避免 `$\Gamma$` / `` `E021` `` 原样露出影响阅读。
 */
export function formatCoachCompactText(raw: string): string {
  if (!raw) return '';
  let text = raw
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1');

  text = text.replace(/\$([^$\n]{1,64})\$/g, (_full, inner: string) => {
    let cleaned = inner.trim();
    for (const [pattern, symbol] of COMPACT_INLINE_LATEX_SYMBOLS) {
      cleaned = cleaned.replace(pattern, symbol);
    }
    return cleaned.includes('\\') ? inner.trim() : cleaned;
  });

  for (const [pattern, symbol] of COMPACT_INLINE_LATEX_SYMBOLS) {
    text = text.replace(pattern, symbol);
  }
  return text.trim();
}
