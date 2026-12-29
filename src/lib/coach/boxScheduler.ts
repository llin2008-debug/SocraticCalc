/**
 * 确定性学习盒排程器与教练输出骨架解析器（移植自 D:\seu\90_scripts\day.py）
 * - 纯函数、零 DOM 依赖、零模型 Token 消耗
 * - 修复原 day.py 回炉盒「到期 2 条却要求 ≥3 题」文案缺陷，并按期末高频优先级与每日上限筛选
 * - 刷新排期时严格保留已有「实际」记录（actual 永不被覆盖）
 */

import type {
  CoachBox,
  CoachBoxActual,
  CoachBoxKind,
  CoachCourseCursor,
  CoachDiagnosticActual,
  CoachExamWindow,
  CoachJournalActual,
  CoachJournalRecord,
  CoachParsedOutput,
  CoachScheduleConfig,
  CoachSlotTemplate,
  CoachState,
  CoachWeekday,
  MistakeCoachMeta
} from '../../types/coach';
import { addDaysToDateKey } from '../db/studyPlanRepo';

export const CN_WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'] as const;

export const BOX_KIND_LABELS: Record<CoachBoxKind, string> = {
  advance: '推进',
  output: '产出',
  review: '回炉',
  debrief: '复盘',
  revision: '复习',
  pre_exam: '考前',
  mock_exam: '限时整卷'
};

export const COACH_ANSWER_SEPARATOR = '━━━ 对答案 ━━━';

/** 将 YYYY-MM-DD 转为 Python 风格 weekday（0=周一 ... 6=周日） */
export function getCoachWeekday(dateKey: string): CoachWeekday {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  if (!m) return 0;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  // JS getUTCDay(): 0=周日, 1=周一 ... 6=周六 → 转换为 0=周一 ... 6=周日
  return ((dt.getUTCDay() + 6) % 7) as CoachWeekday;
}

export function getCoachWeekdayLabel(dateKey: string): string {
  return CN_WEEKDAYS[getCoachWeekday(dateKey)];
}

/** 计算 HH:MM–HH:MM 分钟差 */
export function computeSlotMinutes(start: string, end: string): number {
  const s = /^(\d{1,2}):(\d{2})$/.exec(start.trim());
  const e = /^(\d{1,2}):(\d{2})$/.exec(end.trim());
  if (!s || !e) return 45;
  const m1 = Number(s[1]) * 60 + Number(s[2]);
  const m2 = Number(e[1]) * 60 + Number(e[2]);
  return Math.max(5, m2 - m1);
}

/**
 * 筛选到期未结项回炉错题，按期末高频优先级（examPriority 升序）→ dueDate 升序 → code 升序排列
 */
export function selectDueReviewMistakes(
  metas: ReadonlyArray<MistakeCoachMeta>,
  targetDate: string
): MistakeCoachMeta[] {
  return metas
    .filter(
      (item) =>
        !item.scheduleDone &&
        Boolean(item.dueDate) &&
        item.dueDate <= targetDate
    )
    .sort((a, b) => {
      const pa = Number.isFinite(a.examPriority) ? a.examPriority : 100;
      const pb = Number.isFinite(b.examPriority) ? b.examPriority : 100;
      if (pa !== pb) return pa - pb;
      if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      return a.code.localeCompare(b.code);
    });
}

function findActiveExamWindow(
  schedule: CoachScheduleConfig,
  targetDate: string
): CoachExamWindow | undefined {
  return schedule.examWindows.find(
    (win) => targetDate >= win.startDate && targetDate <= win.endDate
  );
}

function findPrimaryExamOnDate(
  state: CoachState,
  schedule: CoachScheduleConfig,
  targetDate: string
): { subjectId?: string; title: string; scope?: string } | null {
  for (const win of schedule.examWindows) {
    if (win.examDate && win.examDate === targetDate) {
      return {
        subjectId: win.examSubjectId,
        title: win.name,
        scope: win.examScope
      };
    }
  }
  const matchedExam = state.exams.find(
    (ex) => ex.isPrimary && ex.date === targetDate
  );
  if (matchedExam) {
    return {
      subjectId: matchedExam.subjectId,
      title: matchedExam.title,
      scope: matchedExam.scope
    };
  }
  return null;
}

function resolveCourse(
  state: CoachState,
  subjectId?: string
): CoachCourseCursor {
  if (subjectId && state.courses[subjectId]) {
    return state.courses[subjectId];
  }
  const fallbackName =
    subjectId === 'calculus' || subjectId === 'math'
      ? '高数'
      : subjectId === 'linalg'
        ? '线代'
        : subjectId === 'clang'
          ? 'C++'
          : subjectId || '综合';
  return {
    subjectId: subjectId || 'general',
    name: fallbackName,
    ch: '§1.1',
    cursor: 0,
    status: 'learning',
    backlog: false,
    updatedAt: state.updatedAt
  };
}

function buildSingleBox(params: {
  dateKey: string;
  index: number;
  slot: CoachSlotTemplate;
  state: CoachState;
  schedule: CoachScheduleConfig;
  dueMistakes: ReadonlyArray<MistakeCoachMeta>;
  bottleneck: string;
  theme: string;
  loc: string;
}): CoachBox {
  const {
    dateKey,
    index,
    slot,
    state,
    schedule,
    dueMistakes,
    bottleneck,
    theme,
    loc
  } = params;
  const durationMinutes = computeSlotMinutes(slot.start, slot.end);
  const id = `${dateKey}_box_${index}`;
  const kindLabel = BOX_KIND_LABELS[slot.kind];

  if (slot.kind === 'review') {
    const cap = Math.max(
      1,
      Math.min(
        schedule.reviewPerBoxLimit || 6,
        schedule.dailyReviewLimit > 0 ? schedule.dailyReviewLimit : 6
      )
    );
    const picked = dueMistakes.slice(0, cap);
    const rest = Math.max(0, dueMistakes.length - picked.length);
    const codes = picked.map((e) => e.code);
    const codesText = codes.join('、');
    // 修复原 day.py 文案缺陷：验收阈值绝不超过本次实际排入题数
    const passTarget = picked.length > 0 ? Math.min(picked.length, 3) : 2;
    const pickedCount = picked.length;

    return {
      id,
      index,
      start: slot.start,
      end: slot.end,
      durationMinutes,
      kind: 'review',
      kindLabel,
      title: `盒${index} · ${slot.start}–${slot.end} · 回炉`,
      location:
        dueMistakes.length > 0
          ? `全科错题回炉 · 到期 ${dueMistakes.length} 项，本次 ${pickedCount} 条`
          : '全科错题回炉 · 暂无到期项',
      starter:
        pickedCount > 0
          ? `打开回炉队列，只看题干、遮住答案。本次只做：${codesText}`
          : '打开错题本，只看题干；先挑本周最没把握的 2 道闭卷重做',
      body:
        pickedCount > 0
          ? `${codesText}，每题限 8 min；到点停${
              rest > 0 ? `（另 ${rest} 条顺延）` : ''
            }。闭卷独立做出后标排期完成，下次不再排`
          : '本周错题里最没把握的 2 道，每题限 8 min，到点停笔',
      criteria:
        pickedCount > 0
          ? `本次 ${pickedCount} 条里 ≥${passTarget} 题闭卷独立做出（不看笔记与答案），做过的标排期完成`
          : `选做题目中 ≥${passTarget} 题闭卷独立做出（不看笔记与答案）`,
      stuckRule: '做不出 → 标卡住并写下「忘了哪个公式/哪一步」，顺延至下个回炉日',
      reviewMistakeIds: picked.map((e) => e.mistakeId),
      reviewMistakeCodes: codes
    };
  }

  const course = resolveCourse(state, slot.subjectId);
  const name = course.name;
  const book = course.textbook ? `《${course.textbook.replace(/^《|》$/g, '')}》` : '教材';

  if (slot.kind === 'pre_exam') {
    return {
      id,
      index,
      start: slot.start,
      end: slot.end,
      durationMinutes,
      kind: 'pre_exam',
      kindLabel,
      subjectId: course.subjectId,
      subjectName: name,
      title: `盒${index} · ${slot.start}–${slot.end} · 考前`,
      theme: theme || '考试日 · 考前公式卡速览（不做题，不学新内容）',
      location: loc || `${name} · 考试日`,
      starter: '只翻公式卡和错题里的起手信号，**不做题、不学新内容**',
      body: '公式卡逐条默写一遍；把最容易错的两条抄在草稿纸最上面',
      criteria: '公式卡能默写；证件、笔、草稿纸带齐',
      stuckRule: '一慌就停手，回去只看公式卡'
    };
  }

  if (slot.kind === 'output') {
    return {
      id,
      index,
      start: slot.start,
      end: slot.end,
      durationMinutes,
      kind: 'output',
      kindLabel,
      subjectId: course.subjectId,
      subjectName: name,
      title: `盒${index} · ${slot.start}–${slot.end} · 产出（${name}）`,
      location: loc || `${name} · ${course.ch} · 动手产出`,
      starter: '新建源码文件，先手写函数签名与 2 组测试输入（不查参考代码）',
      body: `脱离参考代码重写「${course.ch}」的上机/实践题`,
      criteria: '编译零警告；3 组样例通过',
      stuckRule: '>15 min 无进展 → 只写伪代码，标记未完成，转入回炉'
    };
  }

  if (slot.kind === 'debrief') {
    return {
      id,
      index,
      start: slot.start,
      end: slot.end,
      durationMinutes,
      kind: 'debrief',
      kindLabel,
      subjectId: course.subjectId,
      subjectName: name,
      title: `盒${index} · ${slot.start}–${slot.end} · 复盘`,
      theme: theme || `${name} · 错因复盘`,
      location: loc || `${name} · 复盘`,
      starter: '打开对应试卷/错题和答案，先只标错因，**不重做、不学新内容**',
      body: theme || `${name} 错因归类与高频缺口收口`,
      criteria: '错因写清楚：错在哪一步、该用哪条定理；该背的公式能默写',
      stuckRule: '说不清错因 → 拍题入档错题本，下次问'
    };
  }

  if (slot.kind === 'revision') {
    return {
      id,
      index,
      start: slot.start,
      end: slot.end,
      durationMinutes,
      kind: 'revision',
      kindLabel,
      subjectId: course.subjectId,
      subjectName: name,
      title: `盒${index} · ${slot.start}–${slot.end} · 复习（${name}）`,
      location: loc || `${name} · 考前复习`,
      starter: '合上资料，先默写 3 个核心模板/函数签名，再对照修正',
      body: theme || '把先前出错或卡住的题目脱离参考独立重做一遍',
      criteria: '≥3 个核心点能脱离资料独立写对',
      stuckRule: '>10 min 卡在同一处 → 只写伪代码或思路骨架并标记，次日再看'
    };
  }

  if (slot.kind === 'mock_exam' || theme.startsWith('【限时整卷】')) {
    return {
      id,
      index,
      start: slot.start,
      end: slot.end,
      durationMinutes,
      kind: 'mock_exam',
      kindLabel: BOX_KIND_LABELS.mock_exam,
      subjectId: course.subjectId,
      subjectName: name,
      title: `盒${index} · ${slot.start}–${slot.end} · 限时整卷`,
      theme: theme || `【限时整卷】${name} 闭卷模拟`,
      location: loc || `${name} · 限时整卷`,
      starter: '手机静音放远处，拿出卷子和草稿纸，**计时开始**',
      body: theme || `${name} 整套试卷闭卷连续作答`,
      criteria: '时间到立刻停笔，不补做；对答案后**只记错因，不重做**',
      stuckRule: '单题卡 >8 min → 先跳过，把会做的分先拿到'
    };
  }

  // 补覆盖型推进
  if (course.backlog && !theme) {
    return {
      id,
      index,
      start: slot.start,
      end: slot.end,
      durationMinutes,
      kind: 'advance',
      kindLabel,
      subjectId: course.subjectId,
      subjectName: name,
      title: `盒${index} · ${slot.start}–${slot.end} · 推进（${name}·补覆盖）`,
      location: loc || `${name} · ${course.ch}（补覆盖：整段未做过题）`,
      starter: '翻到最早未做的那一节，先做题号最小的 3 道 + 最后 1 道',
      body: '首尾抽样扫过，只标「不会」，不追求做完',
      criteria: '标出 ≥3 个真不会的点 → 拍照入档错题本，带错因',
      stuckRule: '单题 >8 min 无思路 → 直接标「不会」跳过，别恋战'
    };
  }

  const nextCursor = course.cursor + 1;
  const isCoding = course.subjectId === 'clang';
  if (isCoding) {
    return {
      id,
      index,
      start: slot.start,
      end: slot.end,
      durationMinutes,
      kind: 'advance',
      kindLabel,
      subjectId: course.subjectId,
      subjectName: name,
      title: `盒${index} · ${slot.start}–${slot.end} · 推进（${name}）`,
      location: loc || `${name} · ${course.ch}（游标 ${course.cursor}）`,
      starter: `打开${book}当前页，先手写思路/伪代码，再上机`,
      body: theme || `${course.ch} 编程题从第 ${nextCursor} 题往后做，做到铃响`,
      criteria: '编译零警告；≥2 题通过样例，且能口述每步为什么这么写',
      stuckRule: '>15 min 无进展 → 只写伪代码并标记，跳过'
    };
  }

  const body = theme
    ? theme
    : course.focus
      ? `${course.ch} · ${course.focus}`
      : `${course.ch} 课后题从第 ${nextCursor} 题往后做，做到铃响`;

  const bottleneckAligned =
    !theme && bottleneck && bottleneck.includes(name) ? bottleneck : undefined;

  return {
    id,
    index,
    start: slot.start,
    end: slot.end,
    durationMinutes,
    kind: 'advance',
    kindLabel,
    subjectId: course.subjectId,
    subjectName: name,
    title: `盒${index} · ${slot.start}–${slot.end} · 推进（${name}）`,
    theme: theme || undefined,
    bottleneckAligned,
    location: loc || `${name} · ${course.ch}（游标 ${course.cursor}）`,
    starter: `翻开${book}当前页，先遮住例题答案重做一遍`,
    body,
    criteria: '≥3 道完成并对答案；错题拍照入档错题本',
    stuckRule: '单题 >10 min 无思路 → 写一行「卡在哪步」，跳过'
  };
}

export interface GenerateDailyPlanParams {
  targetDate: string;
  state: CoachState;
  schedule: CoachScheduleConfig;
  mistakeMetas: ReadonlyArray<MistakeCoachMeta>;
  bottleneck: string;
  nowIso?: string;
}

export interface GenerateDailyPlanResult {
  date: string;
  weekdayLabel: string;
  boxes: CoachBox[];
  elasticSlots: Array<{ start: string; end: string }>;
  dueCount: number;
  inExamWindow: boolean;
  isExamDay: boolean;
}

/**
 * 确定性生成目标日期的学习盒排期（零 Token）
 * 优先级：考试当天 > 单日例外 DATE_SLOTS > 考试冲刺窗口 EXAM_SLOTS > 每周固定模板 SLOTS
 */
export function generateDailyBoxes(
  params: GenerateDailyPlanParams
): GenerateDailyPlanResult {
  const { targetDate, state, schedule, mistakeMetas, bottleneck } = params;
  const weekday = getCoachWeekday(targetDate);
  const weekdayLabel = CN_WEEKDAYS[weekday];
  const dueMistakes = selectDueReviewMistakes(mistakeMetas, targetDate);

  const primaryExamToday = findPrimaryExamOnDate(state, schedule, targetDate);
  if (primaryExamToday) {
    const preExamSlot: CoachSlotTemplate = {
      start: '07:00',
      end: '07:30',
      kind: 'pre_exam',
      subjectId: primaryExamToday.subjectId
    };
    const scopeSuffix = primaryExamToday.scope
      ? `（范围 ${primaryExamToday.scope}）`
      : '';
    const box = buildSingleBox({
      dateKey: targetDate,
      index: 1,
      slot: preExamSlot,
      state,
      schedule,
      dueMistakes,
      bottleneck,
      theme: '考试日 · 考前公式卡速览（不做题，不学新内容）',
      loc: `${primaryExamToday.title} · 考试日${scopeSuffix}`
    });
    return {
      date: targetDate,
      weekdayLabel,
      boxes: [box],
      elasticSlots: [],
      dueCount: dueMistakes.length,
      inExamWindow: false,
      isExamDay: true
    };
  }

  const activeWindow = findActiveExamWindow(schedule, targetDate);
  const hasOverride = Object.prototype.hasOwnProperty.call(
    schedule.dateOverrides,
    targetDate
  );

  const slots: CoachSlotTemplate[] = hasOverride
    ? schedule.dateOverrides[targetDate] ?? []
    : activeWindow
      ? activeWindow.weekdaySlots[weekday] ?? schedule.weeklySlots[weekday] ?? []
      : schedule.weeklySlots[weekday] ?? [];

  const subThemes = activeWindow?.dateSubThemes?.[targetDate] ?? [];
  const dayTheme = activeWindow?.dateThemes?.[targetDate] ?? '';
  const dayLoc = activeWindow?.dateLocs?.[targetDate] ?? '';

  const boxes = slots.map((slot, idx) => {
    const resolvedTheme =
      slot.theme ||
      (activeWindow && slot.kind !== 'review'
        ? subThemes[idx] || dayTheme
        : '');
    const resolvedLoc = slot.loc || (activeWindow ? dayLoc : '');
    return buildSingleBox({
      dateKey: targetDate,
      index: idx + 1,
      slot,
      state,
      schedule,
      dueMistakes,
      bottleneck,
      theme: resolvedTheme,
      loc: resolvedLoc
    });
  });

  const elasticSlots = schedule.elasticSlots[weekday] ?? [];

  return {
    date: targetDate,
    weekdayLabel,
    boxes,
    elasticSlots,
    dueCount: dueMistakes.length,
    inExamWindow: Boolean(activeWindow),
    isExamDay: false
  };
}

export function createEmptyJournalActual(
  boxes: ReadonlyArray<CoachBox>,
  nowIso: string
): CoachJournalActual {
  const plannedMinutes = boxes.reduce((sum, b) => sum + b.durationMinutes, 0);
  return {
    boxResults: boxes.map((b) => ({
      boxId: b.id,
      status: 'pending'
    })),
    diagnostics: [
      { index: 1, score: null, maxScore: 10, mode: 'not_done' },
      { index: 2, score: null, maxScore: 10, mode: 'not_done' }
    ],
    stuckPoint: '',
    plannedMinutes,
    submitted: false,
    updatedAt: nowIso
  };
}

/**
 * 刷新或创建每日 Journal：若当天已有记录，仅更新 planBoxes/elasticSlots，绝对保留用户填过的 actual 与 coachOutput
 */
export function buildOrRefreshJournal(params: {
  existing?: CoachJournalRecord | null;
  targetDate: string;
  state: CoachState;
  schedule: CoachScheduleConfig;
  mistakeMetas: ReadonlyArray<MistakeCoachMeta>;
  bottleneck: string;
  nowIso?: string;
}): CoachJournalRecord {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const plan = generateDailyBoxes(params);

  if (!params.existing) {
    return {
      date: plan.date,
      weekdayLabel: plan.weekdayLabel,
      tier: params.state.tier.current,
      bottleneckSnapshot: params.bottleneck,
      planBoxes: plan.boxes,
      elasticSlots: plan.elasticSlots,
      planUpdatedAt: nowIso,
      actual: createEmptyJournalActual(plan.boxes, nowIso),
      updatedAt: nowIso
    };
  }

  // 合并 boxResults：保留已有 boxId 的完成状态与备注
  const prevMap = new Map<string, CoachBoxActual>();
  for (const r of params.existing.actual.boxResults) {
    prevMap.set(r.boxId, r);
  }
  const mergedBoxResults: CoachBoxActual[] = plan.boxes.map((b) => {
    const existingRes = prevMap.get(b.id);
    return existingRes ?? { boxId: b.id, status: 'pending' };
  });

  return {
    ...params.existing,
    weekdayLabel: plan.weekdayLabel,
    tier: params.state.tier.current,
    bottleneckSnapshot: params.bottleneck,
    planBoxes: plan.boxes,
    elasticSlots: plan.elasticSlots,
    planUpdatedAt: nowIso,
    actual: {
      ...params.existing.actual,
      boxResults: mergedBoxResults,
      plannedMinutes: plan.boxes.reduce((sum, b) => sum + b.durationMinutes, 0)
    },
    updatedAt: nowIso
  };
}

/**
 * 解析并校验晚间教练纯文本输出（按 COACH.md §四点五骨架，禁止 JSON，拆出「━━━ 对答案 ━━━」供前端折叠锁定）
 */
export function parseCoachReportOutput(
  rawText: string,
  targetDate: string,
  generatedAt = new Date().toISOString()
): CoachParsedOutput {
  const text = rawText.replace(/\r\n/g, '\n').trim();
  const violations: string[] = [];

  // 1. 禁止 JSON 泄漏检查
  if (
    /```json\b/i.test(text) ||
    /^\s*\{[\s\S]*"(?:review|quiz|diagnosis)"\s*:/m.test(text)
  ) {
    violations.push('输出包含被禁止的 JSON 结构或 review/quiz/diagnosis 字段');
  }

  // 2. 第一行标题检查
  const expectedHeader = `【${targetDate}计划】`;
  const firstLine = text.split('\n')[0]?.trim() ?? '';
  if (firstLine !== expectedHeader) {
    violations.push(`首行必须为 ${expectedHeader}`);
  }

  // 3. 拆分「━━━ 对答案 ━━━」前后（便于前端闭卷锁定答案区）
  const sepIndex = text.indexOf(COACH_ANSWER_SEPARATOR);
  const frontPart = sepIndex >= 0 ? text.slice(0, sepIndex).trim() : text;
  const answerSection =
    sepIndex >= 0
      ? text.slice(sepIndex + COACH_ANSWER_SEPARATOR.length).trim()
      : '';

  if (sepIndex < 0) {
    violations.push(`缺少分隔线 ${COACH_ANSWER_SEPARATOR}`);
  }

  const extractTag = (labelPattern: RegExp): string => {
    const match = labelPattern.exec(frontPart);
    if (!match || match.index === undefined) return '';
    const start = match.index + match[0].length;
    const rest = frontPart.slice(start);
    const nextTag = /\n(?=【[^】]+】)/.exec(rest);
    return (nextTag ? rest.slice(0, nextTag.index) : rest).trim();
  };

  const planSection = extractTag(new RegExp(`^【${targetDate}计划】`, 'm'));
  const cutSection = extractTag(/^【砍】/m);
  const criteriaSection = extractTag(/^【判据】/m);
  const diagnosticSection = extractTag(/^【诊断题】[^\n]*/m);
  const attributionSection = extractTag(/^【归因】/m);

  if (!cutSection) violations.push('缺少【砍】段落');
  if (!criteriaSection) violations.push('缺少【判据】段落');
  if (!diagnosticSection) violations.push('缺少【诊断题】段落');
  if (!attributionSection) violations.push('缺少【归因】段落');
  if (sepIndex >= 0 && !answerSection) violations.push('【对答案】区域内容为空');

  // 4. 禁止口吻检查
  if (/我认为/.test(text)) {
    violations.push('出现禁止用语「我认为」');
  }

  return {
    rawText: text,
    planSection,
    cutSection,
    criteriaSection,
    diagnosticSection,
    attributionSection,
    answerSection,
    hasValidSkeleton: violations.length === 0,
    violations,
    generatedAt
  };
}

/**
 * 按消息 ID 解析某张 CoachDiagnosticCard 的已保存诊断成绩回显：
 * - 优先精确匹配 diagnosticsByMessageId[messageId]；
 * - 若当日已有按消息 ID 记录的提交，则其他/后续新生成的诊断卡返回 undefined，保持默认锁定防剧透；
 * - 兼容旧版本未记录 messageId 的单卡数据：仅回显至当日首张诊断卡，绝不连带展开后续新卡。
 */
export function resolveDiagnosticCardInitialState(params: {
  messageId: string;
  firstDiagnosticMessageIdOfDate?: string;
  actual?: CoachJournalActual | null;
}): {
  initialDiagnostics?: CoachDiagnosticActual[];
  initialStuckPoint?: string;
} {
  const { messageId, firstDiagnosticMessageIdOfDate, actual } = params;
  if (!actual) return {};

  const byMsg = actual.diagnosticsByMessageId;
  if (byMsg && Object.prototype.hasOwnProperty.call(byMsg, messageId)) {
    const entry = byMsg[messageId];
    return {
      initialDiagnostics: entry.diagnostics,
      initialStuckPoint: entry.stuckPoint ?? actual.stuckPoint
    };
  }

  const hasPerMessageTracking = Boolean(
    actual.diagnosticMessageId || (byMsg && Object.keys(byMsg).length > 0)
  );
  if (hasPerMessageTracking) {
    if (actual.diagnosticMessageId === messageId) {
      return {
        initialDiagnostics: actual.diagnostics,
        initialStuckPoint: actual.stuckPoint
      };
    }
    return {};
  }

  const hasSavedLegacy = actual.diagnostics.some(
    (d) => d.score !== null || d.mode !== 'not_done'
  );
  if (hasSavedLegacy && firstDiagnosticMessageIdOfDate === messageId) {
    return {
      initialDiagnostics: actual.diagnostics,
      initialStuckPoint: actual.stuckPoint
    };
  }

  return {};
}

/**
 * 解析诊断题真正归属的目标日期 YYYY-MM-DD：
 * - 优先从正文解析 `【YYYY-MM-DD计划】`（兼容偶发空格）并校验年月日合法性；
 * - 解析不到时兜底返回 `addDaysToDateKey(messageDateKey, 1)`，避免昨夜或跨午夜生成错位。
 */
export function resolveDiagnosticTargetDateKey(
  rawText: string,
  messageDateKey: string
): string {
  const match = /【(\d{4})-(\d{2})-(\d{2})\s*计划】/.exec(rawText);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const dt = new Date(Date.UTC(year, month - 1, day));
    if (
      dt.getUTCFullYear() === year &&
      dt.getUTCMonth() === month - 1 &&
      dt.getUTCDate() === day
    ) {
      return `${match[1]}-${match[2]}-${match[3]}`;
    }
  }
  return addDaysToDateKey(messageDateKey, 1);
}

/**
 * 按消息 ID 解析某张 CoachDiagnosticCard 的已保存诊断成绩回显（兼容旧逻辑错位历史数据）：
 * - 先在目标日期 `targetActual` 查找；
 * - 若未命中且提供了 `legacyActual`（前一日旧记录），仅做只读回退读取，不连带剧透后续新卡。
 */
export function resolveDiagnosticCardInitialStateWithFallback(params: {
  messageId: string;
  firstDiagnosticMessageIdOfDate?: string;
  targetActual?: CoachJournalActual | null;
  legacyActual?: CoachJournalActual | null;
}): {
  initialDiagnostics?: CoachDiagnosticActual[];
  initialStuckPoint?: string;
} {
  const { messageId, firstDiagnosticMessageIdOfDate, targetActual, legacyActual } =
    params;

  const fromTarget = resolveDiagnosticCardInitialState({
    messageId,
    firstDiagnosticMessageIdOfDate,
    actual: targetActual
  });
  if (fromTarget.initialDiagnostics) {
    return fromTarget;
  }

  if (legacyActual && legacyActual !== targetActual) {
    return resolveDiagnosticCardInitialState({
      messageId,
      firstDiagnosticMessageIdOfDate,
      actual: legacyActual
    });
  }

  return {};
}
