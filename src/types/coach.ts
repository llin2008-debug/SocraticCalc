/**
 * 每日学习教练系统类型定义（v3-personal）
 * - 独立于共享冻结契约 src/types/{rag,mistake,settings}.ts
 * - 全部持久化状态统一落入 Dexie pluginData（pluginId: 'builtin-coach'），不升级 SCHEMA_VERSION
 */

export type CoachTier = 'A' | 'B' | 'C';

/** 0 = 周一 ... 6 = 周日（与 Python date.weekday() 及 D:\seu\90_scripts\day.py 保持一致） */
export type CoachWeekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type CoachBoxKind =
  | 'advance'
  | 'output'
  | 'review'
  | 'debrief'
  | 'revision'
  | 'pre_exam'
  | 'mock_exam';

export type CoachErrorCategory = '概念' | '步骤' | '粗心' | '审题' | '未分类';

export type CoachMistakeKind = 'error' | 'efficiency';

export type CoachWeaknessStatus = 'passed' | 'partial' | 'blocked' | 'untested';

export type CoachAttemptMode =
  | 'independent'
  | 'with_notes'
  | 'not_done'
  | 'self_reported';

export interface CoachGoalItem {
  id: string;
  label: string;
  criterion: string;
}

export interface CoachCourseCursor {
  subjectId: string;
  name: string;
  textbook?: string;
  ch: string;
  cursor: number;
  status: 'learning' | 'paused' | 'completed';
  backlog: boolean;
  focus?: string;
  canSolo?: string;
  note?: string;
  updatedAt: string;
}

export interface CoachExamEntry {
  id: string;
  subjectId?: string;
  title: string;
  /** YYYY-MM-DD */
  date: string;
  timeRange?: string;
  location?: string;
  mode?: string;
  scope?: string;
  weightNote?: string;
  isPrimary?: boolean;
}

export interface CoachState {
  goals: CoachGoalItem[];
  tier: {
    current: CoachTier;
    probe: CoachTier | null;
    frozenUntil: string | null;
    weeksAtTier: number;
  };
  timeFactor: number;
  streak: {
    days: number;
    lastDay: string | null;
    missedDates: string[];
  };
  buffer: {
    usedThisWeek: boolean;
    unusedStreak: number;
  };
  lastWeekSolvedNew: boolean | null;
  courses: Record<string, CoachCourseCursor>;
  exams: CoachExamEntry[];
  updatedAt: string;
}

export interface CoachSlotTemplate {
  /** HH:MM */
  start: string;
  /** HH:MM */
  end: string;
  kind: CoachBoxKind;
  subjectId?: string;
  theme?: string;
  loc?: string;
}

export interface CoachTimeSlotRange {
  start: string;
  end: string;
}

export interface CoachExamWindow {
  id: string;
  name: string;
  /** YYYY-MM-DD（含） */
  startDate: string;
  /** YYYY-MM-DD（含） */
  endDate: string;
  /** 考试当天日期（YYYY-MM-DD），当天强制切换为单场 30min 考前速览 */
  examDate?: string;
  examSubjectId?: string;
  examScope?: string;
  weekdaySlots: Partial<Record<CoachWeekday, CoachSlotTemplate[]>>;
  dateThemes?: Record<string, string>;
  dateSubThemes?: Record<string, string[]>;
  dateLocs?: Record<string, string>;
}

export interface CoachScheduleConfig {
  weeklySlots: Record<CoachWeekday, CoachSlotTemplate[]>;
  elasticSlots: Partial<Record<CoachWeekday, CoachTimeSlotRange[]>>;
  /** 单日例外：日期 YYYY-MM-DD -> 当天排期（空数组表示考试/外事日不排盒） */
  dateOverrides: Record<string, CoachSlotTemplate[]>;
  examWindows: CoachExamWindow[];
  /** COACH.md §五：每日回炉硬上限（默认 2，可配置 1..6） */
  dailyReviewLimit: number;
  /** 单盒最大回炉条目数（默认 6） */
  reviewPerBoxLimit: number;
  /** 晚间汇报提醒时间（默认 21:30） */
  dailyReportTime: string;
  /** 周审计日（默认 6 = 周日） */
  weeklyAuditWeekday: CoachWeekday;
  /** 周审计提醒时间（默认 21:00） */
  weeklyAuditTime: string;
  updatedAt: string;
}

export interface CoachBox {
  id: string;
  index: number;
  start: string;
  end: string;
  durationMinutes: number;
  kind: CoachBoxKind;
  kindLabel: string;
  subjectId?: string;
  subjectName?: string;
  title: string;
  theme?: string;
  bottleneckAligned?: string;
  location: string;
  starter: string;
  body: string;
  criteria: string;
  stuckRule: string;
  reviewMistakeIds?: string[];
  reviewMistakeCodes?: string[];
}

export interface CoachBoxActual {
  boxId: string;
  status: 'done' | 'failed' | 'skipped' | 'pending';
  actualMinutes?: number;
  note?: string;
}

export interface CoachDiagnosticActual {
  index: 1 | 2;
  /** 10 分制得分，未做/未填为 null */
  score: number | null;
  maxScore: number;
  mode: CoachAttemptMode;
  topicTag?: string;
}

export interface CoachDiagnosticSubmissionRecord {
  diagnostics: CoachDiagnosticActual[];
  stuckPoint?: string;
  savedAt: string;
}

export interface CoachJournalActual {
  boxResults: CoachBoxActual[];
  diagnostics: CoachDiagnosticActual[];
  /** 最近一次提交诊断卡成绩的消息 ID，用于避免同日后续新诊断卡被误判已提交而自动展开 */
  diagnosticMessageId?: string;
  /** 按消息 ID 隔离保存的同日多套诊断卡成绩，兼容同日重出题/加练互不剧透 */
  diagnosticsByMessageId?: Record<string, CoachDiagnosticSubmissionRecord>;
  stuckPoint: string;
  actualMinutes?: number;
  plannedMinutes?: number;
  /** 高压日/考试日保底模式（仅 3 行实际 + 1 道无钩子诊断题） */
  highPressureFallback?: boolean;
  /** 标记用户是否已主动提交当日实际（用于「不审空表」校验） */
  submitted: boolean;
  updatedAt: string;
}

export interface CoachParsedOutput {
  rawText: string;
  planSection: string;
  cutSection: string;
  criteriaSection: string;
  diagnosticSection: string;
  attributionSection: string;
  answerSection: string;
  hasValidSkeleton: boolean;
  violations: string[];
  generatedAt: string;
}

export interface CoachDiagnosticPromptSnapshot {
  messageId: string;
  rawText: string;
  createdAt: string;
}

export interface CoachJournalRecord {
  /** YYYY-MM-DD */
  date: string;
  weekdayLabel: string;
  tier: CoachTier;
  bottleneckSnapshot: string;
  planBoxes: CoachBox[];
  elasticSlots: CoachTimeSlotRange[];
  /** 与 actual.updatedAt 独立，确保 PC 重排计划与手机勾选实际双端合并互不覆盖 */
  planUpdatedAt: string;
  actual: CoachJournalActual;
  coachOutput?: CoachParsedOutput;
  /** 目标日期的闭卷诊断题快照（可选，向后兼容旧记录与 E2EE 同步，不升级 SCHEMA_VERSION） */
  diagnosticPrompt?: CoachDiagnosticPromptSnapshot;
  updatedAt: string;
}

/** 错题本旁路教练元数据（不修改冻结契约 src/types/mistake.ts） */
export interface MistakeCoachMeta {
  mistakeId: string;
  /** 顺序编号，如 E020 */
  code: string;
  title: string;
  subjectId?: string;
  servesGoal?: string;
  kind: CoachMistakeKind;
  errType: CoachErrorCategory;
  source?: string;
  /** YYYY-MM-DD 回炉到期日 */
  dueDate: string;
  confirmed: boolean;
  /** 排期完成标记（不再排入回炉盒；严禁等同于掌握证据） */
  scheduleDone: boolean;
  /** 闭卷无钩子独立通过次数（≥2 次方可升级弱点档案） */
  independentPasses: number;
  /** 期末高频命中优先级（数值越小越优先，默认 100） */
  examPriority: number;
  /** 起手信号 */
  triggerSignal?: string;
  /** 更快路线 */
  fastRoute?: string;
  lastAttemptDate?: string;
  lastAttemptMode?: CoachAttemptMode;
  updatedAt: string;
}

export interface CoachWeaknessEntry {
  id: string;
  domain: string;
  subjectId?: string;
  status: CoachWeaknessStatus;
  evidence: string;
  linkedMistakeCodes: string[];
  /** 独立迁移验证通过次数 */
  migrationPasses: number;
  updatedAt: string;
}

/** 考前禁读卷物理锁（阻止 RAG 检索与 Agent 读取未考真题/模拟卷） */
export interface CoachExamLockEntry {
  id: string;
  targetType: 'rag_doc' | 'exam_set' | 'keyword';
  targetId: string;
  label: string;
  locked: boolean;
  /** 可选自动解锁日期 YYYY-MM-DD（过期后仍建议显式确认或按策略放行） */
  unlockAfterDate?: string;
  reason?: string;
  updatedAt: string;
}

export type WeeklyAuditWarningCode =
  | 'consecutive_100_too_easy'
  | 'false_mastery'
  | 'oral_only_not_evidence'
  | 'low_completion'
  | 'low_review_rate'
  | 'review_all_pass_extend_interval';

export interface WeeklyAuditWarning {
  code: WeeklyAuditWarningCode;
  message: string;
}

export interface WeeklyAuditSummary {
  weekCode: string;
  startDate: string;
  endDate: string;
  boxesPlanned: number;
  boxesDone: number;
  completionRate: number | null;
  completionMet: boolean;
  /** 严格独立诊断得分（翻笔记/口述/未做不计入分子） */
  diagIndependentScore: number;
  diagIndependentMax: number;
  diagIndependentRate: number | null;
  /** 原始卷面诊断得分（含翻笔记） */
  diagRawScore: number;
  diagRawMax: number;
  diagRawRate: number | null;
  diagMet: boolean;
  reviewDueCount: number;
  reviewDoneCount: number;
  reviewRate: number | null;
  reviewMet: boolean;
  consecutivePerfectDiagDays: number;
  oralOnlyCount: number;
  warnings: WeeklyAuditWarning[];
  recommendedTierAction: 'hold' | 'probe_up' | 'step_down' | 'extend_interval';
  computedAt: string;
}

export interface CoachWeekPlan {
  weekCode: string;
  startDate: string;
  endDate: string;
  bottleneck: string;
  /** 下周取舍（只写砍掉什么） */
  cuts: string[];
  /** 本周不做 */
  notDoing: string[];
  history: WeeklyAuditSummary[];
  updatedAt: string;
}

/** PersonalAgent「本周教练」独立线程元数据（周日审计后自动归档滚周） */
export interface CoachWeeklyThreadMeta {
  weekCode: string;
  startDate: string;
  endDate: string;
  archived: boolean;
  archivedAt?: string;
  messageCount: number;
  /** 本周教练线程滚动压缩摘要（可选，向后兼容旧记录与 E2EE 同步） */
  contextSummary?: string;
  /** 已被归并进 contextSummary 的早期消息条数（可选，向后兼容） */
  summarizedCount?: number;
  updatedAt: string;
}
