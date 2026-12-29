/**
 * 响应式「今日计划」面板与页面组件（v3-personal Phase 2.5）
 * - 支持 layout="sidebar"（桌面 PersonalAgent 右侧 360px 独立滚动栏）与 layout="page"（移动端全屏计划视图 / 独立页）
 * - 支持传入 sharedCoach / sharedStudyPlan 复用父级状态，避免同屏双份 useCoachTrack 实例导致不同步
 * - 内置 useLiveTodayKey() 跨午夜与前台唤醒自动刷新日期键
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Check,
  Download,
  ListTodo,
  Plus,
  Sparkles,
  Trash2
} from 'lucide-react';
import { useLiveTodayKey } from '../../hooks/useLiveTodayKey';
import { buildStudyPlanIcs } from '../../lib/agent/icsUtils';
import type { PersonalAgentHostBridge } from '../../lib/agent/personalAgentTools';
import {
  addDaysToDateKey,
  computeDaysUntilDeadline,
  getLocalDateKey,
  loadStudyPlan,
  saveStudyPlan,
  sortActiveDeadlines
} from '../../lib/db/studyPlanRepo';
import type {
  DailyTodoItem,
  DeadlinePriority,
  StudyDeadlineItem,
  StudyPlanData
} from '../../types/personalAgent';
import { CoachPlanSection } from './CoachPlanSection';
import { useCoachTrack, type UseCoachTrackResult } from './useCoachTrack';

function formatCountdownBadge(daysLeft: number | null): {
  text: string;
  toneClass: string;
} {
  if (daysLeft === null) {
    return { text: '未定', toneClass: 'bg-surface text-muted' };
  }
  if (daysLeft < 0) {
    return {
      text: `逾期 ${Math.abs(daysLeft)} 天`,
      toneClass: 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
    };
  }
  if (daysLeft === 0) {
    return {
      text: '今天截止',
      toneClass: 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
    };
  }
  if (daysLeft <= 3) {
    return {
      text: `剩 ${daysLeft} 天`,
      toneClass: 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
    };
  }
  if (daysLeft <= 7) {
    return {
      text: `剩 ${daysLeft} 天`,
      toneClass: 'bg-amber-500/12 text-amber-800 dark:text-amber-300'
    };
  }
  return {
    text: `剩 ${daysLeft} 天`,
    toneClass: 'bg-surface text-muted'
  };
}

export interface AgentPlanPageProps {
  agentName: string;
  planRevision: number;
  bridge: PersonalAgentHostBridge;
  onOpenReviewModal: () => void;
  onOpenDiagnosticModal?: () => void;
  onOpenToolboxModal: () => void;
  onStartEveningReport: (draft: string) => void;
  onOpenAgent: (track?: 'general' | 'coach') => void;
  /** 布局模式：sidebar=桌面右侧 360px 紧凑栏；page=全屏纵向滚动视图 */
  layout?: 'sidebar' | 'page';
  /** 可选实时日期键（传入共享状态时建议由父级 useLiveTodayKey 传入） */
  todayKey?: string;
  /** 复用父级 PersonalAgentPane 的共享 coach 实例，避免双实例状态分裂 */
  sharedCoach?: UseCoachTrackResult;
  /** 复用父级 PersonalAgentPane 的共享 studyPlan 状态 */
  sharedStudyPlan?: StudyPlanData;
  /** 父级共享 studyPlan 变更回调 */
  onSharedStudyPlanChange?: (next: StudyPlanData) => void;
  /** 是否内嵌于 PersonalAgent 工作台（隐藏冗余的“打开 Agent 对话”按钮） */
  embeddedInAgent?: boolean;
  /** 移动端内嵌计划视图返回对话按钮回调 */
  onBackToChat?: () => void;
}

interface AgentPlanViewProps {
  agentName: string;
  bridge: PersonalAgentHostBridge;
  todayKey: string;
  layout: 'sidebar' | 'page';
  embeddedInAgent: boolean;
  coach: UseCoachTrackResult;
  studyPlan: StudyPlanData;
  onStudyPlanChange: (next: StudyPlanData) => void;
  onOpenReviewModal: () => void;
  onOpenDiagnosticModal?: () => void;
  onOpenToolboxModal: () => void;
  onStartEveningReport: (draft: string) => void;
  onOpenAgent: (track?: 'general' | 'coach') => void;
  onBackToChat?: () => void;
}

const AgentPlanView: React.FC<AgentPlanViewProps> = ({
  agentName,
  bridge,
  todayKey,
  layout,
  embeddedInAgent,
  coach,
  studyPlan,
  onStudyPlanChange,
  onOpenReviewModal,
  onOpenDiagnosticModal,
  onOpenToolboxModal,
  onStartEveningReport,
  onOpenAgent,
  onBackToChat
}) => {
  const isSidebar = layout === 'sidebar';
  const [icsExportTip, setIcsExportTip] = useState('');
  const [newDdlOpen, setNewDdlOpen] = useState(false);
  const [newDdlTitle, setNewDdlTitle] = useState('');
  const [newDdlDate, setNewDdlDate] = useState(() =>
    addDaysToDateKey(todayKey, 7)
  );
  const [newDdlPriority, setNewDdlPriority] = useState<DeadlinePriority>('high');
  const [newTodoTitle, setNewTodoTitle] = useState('');

  const activeDeadlines = useMemo(
    () => sortActiveDeadlines(studyPlan.deadlines, todayKey),
    [studyPlan.deadlines, todayKey]
  );
  const todayTodos = useMemo(
    () => studyPlan.todos.filter((t) => t.date === todayKey),
    [studyPlan.todos, todayKey]
  );
  const pendingTodoCount = useMemo(
    () => todayTodos.filter((t) => !t.completed).length,
    [todayTodos]
  );

  const showTip = (msg: string) => {
    setIcsExportTip(msg);
    window.setTimeout(() => setIcsExportTip(''), 2600);
  };

  const handleToggleNewDdlForm = () => {
    setNewDdlOpen((prev) => {
      const next = !prev;
      if (next) {
        setNewDdlDate(addDaysToDateKey(todayKey, 7));
      }
      return next;
    });
  };

  const handleExportCoachIcs = async () => {
    try {
      const tip = await coach.handleExportCoachScheduleIcs();
      showTip(tip);
    } catch {
      showTip('导出教练日历失败，请重试');
    }
  };

  const handleExportPlanIcs = async () => {
    try {
      const built = buildStudyPlanIcs(studyPlan, { todayKey });
      if (built.eventCount === 0) {
        showTip('暂无可导出的未完成 DDL 或待办');
        return;
      }
      const { exportFile, sanitizeExportFilename } = await import(
        '../../services/fileExport'
      );
      await exportFile({
        content: built.content,
        fileName: sanitizeExportFilename(`SocraticCalc复习计划-${todayKey}`, '.ics'),
        mimeType: 'text/calendar;charset=utf-8',
        shareTitle: 'SocraticCalc 复习计划日历'
      });
      showTip(`已导出 ${built.eventCount} 条 DDL/待办日程`);
    } catch {
      showTip('导出 .ics 失败，请重试');
    }
  };

  const handleWeeklyRollover = async () => {
    const res = await coach.handleTriggerWeeklyRollover();
    showTip(`已封存 ${res.archivedWeekCode}，开启 ${res.nextMeta.weekCode}`);
  };

  const handleSubmitDeadline = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newDdlTitle.trim();
    if (!title) return;
    const nowIso = new Date().toISOString();
    const item: StudyDeadlineItem = {
      id: `ddl_${Date.now()}`,
      title,
      dueDate: newDdlDate || addDaysToDateKey(todayKey, 7),
      priority: newDdlPriority,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    const nextPlan = await saveStudyPlan({
      ...studyPlan,
      deadlines: [item, ...studyPlan.deadlines]
    });
    onStudyPlanChange(nextPlan);
    setNewDdlTitle('');
    setNewDdlOpen(false);
    bridge.onDataMutated();
  };

  const handleToggleDeadline = async (id: string) => {
    const nowIso = new Date().toISOString();
    const nextPlan = await saveStudyPlan({
      ...studyPlan,
      deadlines: studyPlan.deadlines.map((d) =>
        d.id === id ? { ...d, completed: !d.completed, updatedAt: nowIso } : d
      )
    });
    onStudyPlanChange(nextPlan);
    bridge.onDataMutated();
  };

  const handleDeleteDeadline = async (id: string) => {
    const nextPlan = await saveStudyPlan({
      ...studyPlan,
      deadlines: studyPlan.deadlines.filter((d) => d.id !== id)
    });
    onStudyPlanChange(nextPlan);
    bridge.onDataMutated();
  };

  const handleSubmitTodo = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTodoTitle.trim();
    if (!title) return;
    const nowIso = new Date().toISOString();
    const item: DailyTodoItem = {
      id: `todo_${Date.now()}`,
      date: todayKey,
      title,
      completed: false,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    const nextPlan = await saveStudyPlan({
      ...studyPlan,
      todos: [...studyPlan.todos, item]
    });
    onStudyPlanChange(nextPlan);
    setNewTodoTitle('');
    bridge.onDataMutated();
  };

  const handleToggleTodo = async (id: string) => {
    const nowIso = new Date().toISOString();
    const nextPlan = await saveStudyPlan({
      ...studyPlan,
      todos: studyPlan.todos.map((t) =>
        t.id === id ? { ...t, completed: !t.completed, updatedAt: nowIso } : t
      )
    });
    onStudyPlanChange(nextPlan);
    bridge.onDataMutated();
  };

  const handleDeleteTodo = async (id: string) => {
    const nextPlan = await saveStudyPlan({
      ...studyPlan,
      todos: studyPlan.todos.filter((t) => t.id !== id)
    });
    onStudyPlanChange(nextPlan);
    bridge.onDataMutated();
  };

  const boxesDone =
    coach.todayJournal?.actual.boxResults.filter((r) => r.status === 'done')
      .length ?? 0;
  const boxesTotal = coach.todayJournal?.planBoxes.length ?? 0;

  const deadlineSection = (
    <section
      className={
        isSidebar
          ? 'space-y-2.5 border-b border-ink/[0.06] pb-4'
          : 'space-y-2.5 rounded-2xl border border-border/80 bg-surface/25 p-4'
      }
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
          <CalendarClock className="h-3.5 w-3.5 text-accent" />
          <span>DDL 倒计时</span>
          <span className="tabular-nums text-[11px] font-normal text-muted">
            ({activeDeadlines.length})
          </span>
        </div>
        <div className="flex items-center gap-1">
          {(activeDeadlines.length > 0 || pendingTodoCount > 0) && (
            <button
              type="button"
              data-agent-export-ics-btn="true"
              onClick={() => void handleExportPlanIcs()}
              title="将未完成 DDL 与待办导出为 .ics 日历文件（可导入手机系统日历）"
              className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
            >
              <Download className="h-3 w-3" />
              <span>导出 .ics</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleToggleNewDdlForm}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
          >
            <Plus className="h-3 w-3" />
            <span>新增</span>
          </button>
        </div>
      </div>

      {newDdlOpen && (
        <form
          onSubmit={(e) => void handleSubmitDeadline(e)}
          className="space-y-2 rounded-xl border border-border bg-canvas p-2.5 text-xs"
        >
          <input
            type="text"
            value={newDdlTitle}
            onChange={(e) => setNewDdlTitle(e.target.value)}
            placeholder="如：高等数学期末考试"
            className="w-full rounded-lg border border-border bg-surface/40 px-2.5 py-1.5 text-xs text-ink focus:border-accent/55 focus:outline-none"
          />
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={newDdlDate}
              onChange={(e) => setNewDdlDate(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-border bg-surface/40 px-2 py-1 text-xs text-ink focus:border-accent/55 focus:outline-none"
            />
            <select
              value={newDdlPriority}
              onChange={(e) =>
                setNewDdlPriority(e.target.value as DeadlinePriority)
              }
              className="rounded-lg border border-border bg-surface/40 px-2 py-1 text-xs text-ink focus:outline-none"
            >
              <option value="high">高优</option>
              <option value="medium">常规</option>
              <option value="low">低优</option>
            </select>
          </div>
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setNewDdlOpen(false)}
              className="rounded-lg px-2 py-1 text-[11px] text-muted hover:text-ink"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={!newDdlTitle.trim()}
              className="sc-btn-primary rounded-lg px-2.5 py-1 text-[11px] font-medium"
            >
              保存 DDL
            </button>
          </div>
        </form>
      )}

      {activeDeadlines.length === 0 ? (
        <p className="text-xs text-muted/80">
          暂无进行中的 DDL，可直接告诉{agentName}「1月5号高数期末考，加个提醒」。
        </p>
      ) : (
        <div className="space-y-1.5">
          {activeDeadlines.map((ddl) => {
            const days = computeDaysUntilDeadline(ddl.dueDate, todayKey);
            const badge = formatCountdownBadge(days);
            return (
              <div
                key={ddl.id}
                className="group flex items-start justify-between gap-2 rounded-xl border border-border/75 bg-canvas px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-xs font-medium text-ink">
                      {ddl.title}
                    </span>
                    <span
                      className={`tabular-nums shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${badge.toneClass}`}
                    >
                      {badge.text}
                    </span>
                  </div>
                  <p className="tabular-nums mt-0.5 text-[11px] text-muted">
                    {ddl.dueDate}
                    {ddl.subject ? ` · ${ddl.subject}` : ''}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-0.5 opacity-65 transition-opacity group-hover:opacity-100">
                  <button
                    type="button"
                    title="标为已完成"
                    onClick={() => void handleToggleDeadline(ddl.id)}
                    className="rounded-md p-1 text-muted hover:bg-surface hover:text-[var(--success)]"
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="删除 DDL"
                    onClick={() => void handleDeleteDeadline(ddl.id)}
                    className="rounded-md p-1 text-muted hover:bg-rose-500/10 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );

  const todoSection = (
    <section
      className={
        isSidebar
          ? 'space-y-2.5'
          : 'space-y-2.5 rounded-2xl border border-border/80 bg-surface/25 p-4'
      }
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
          <ListTodo className="h-3.5 w-3.5 text-accent" />
          <span>今日复习待办</span>
          <span className="tabular-nums text-[11px] font-normal text-muted">
            ({todayTodos.length - pendingTodoCount}/{todayTodos.length})
          </span>
        </div>
      </div>

      <form
        onSubmit={(e) => void handleSubmitTodo(e)}
        className="flex items-center gap-1.5"
      >
        <input
          type="text"
          value={newTodoTitle}
          onChange={(e) => setNewTodoTitle(e.target.value)}
          placeholder="快速添加今日待办…"
          className="min-w-0 flex-1 rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-xs text-ink placeholder:text-muted/65 focus:border-accent/55 focus:outline-none"
        />
        <button
          type="submit"
          disabled={!newTodoTitle.trim()}
          className="sc-btn-primary inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
          aria-label="添加待办"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </form>

      {todayTodos.length === 0 ? (
        <p className="text-xs text-muted/80">
          今日待办为空，可以让{agentName}结合到期卡与错题自动为你排程。
        </p>
      ) : (
        <div className="space-y-1.5">
          {todayTodos.map((todo) => (
            <div
              key={todo.id}
              className="group flex items-start gap-2 rounded-xl border border-border/70 bg-canvas px-2.5 py-2"
            >
              <input
                type="checkbox"
                checked={todo.completed}
                onChange={() => void handleToggleTodo(todo.id)}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer accent-accent"
              />
              <div className="min-w-0 flex-1">
                <p
                  className={`text-xs leading-5 ${
                    todo.completed ? 'text-muted line-through' : 'text-ink'
                  }`}
                >
                  {todo.title}
                </p>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10px] text-muted">
                  {todo.estimatedMinutes && (
                    <span className="tabular-nums">
                      约 {todo.estimatedMinutes} 分钟
                    </span>
                  )}
                  {todo.linkedTab && (
                    <button
                      type="button"
                      onClick={() => bridge.onNavigateTab(todo.linkedTab!)}
                      className="inline-flex items-center gap-0.5 font-medium text-accent hover:underline"
                    >
                      <span>前往</span>
                      <ArrowRight className="h-2.5 w-2.5" />
                    </button>
                  )}
                </div>
              </div>
              <button
                type="button"
                title="删除待办"
                onClick={() => void handleDeleteTodo(todo.id)}
                className="rounded p-0.5 text-muted opacity-0 transition-opacity hover:text-rose-600 group-hover:opacity-100"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );

  const coachSection = (
    <CoachPlanSection
      todayJournal={coach.todayJournal}
      coachState={coach.coachState}
      weekPlan={coach.coachWeekPlan}
      weeklyAudit={coach.weeklyAudit}
      dueReviewCount={coach.dueReviewItems.length}
      activeLockCount={coach.activeLockCount}
      highPressureMode={coach.highPressureMode}
      onToggleBoxDone={(id) => void coach.handleToggleCoachBoxDone(id)}
      onStepCourseCursor={(subjId) => void coach.handleStepCourseCursor(subjId)}
      onToggleHighPressure={coach.setHighPressureMode}
      onOpenReviewModal={onOpenReviewModal}
      onOpenDiagnosticModal={onOpenDiagnosticModal}
      onOpenImportModal={onOpenToolboxModal}
      onExportCoachIcs={() => void handleExportCoachIcs()}
      onTriggerEveningReport={() =>
        onStartEveningReport(coach.buildTodayEveningReportDraft())
      }
      onTriggerWeeklyRollover={() => void handleWeeklyRollover()}
    />
  );

  if (isSidebar) {
    return (
      <div
        data-agent-plan-page="true"
        data-agent-plan-layout="sidebar"
        className="flex min-w-0 flex-col gap-4 p-3.5 pb-8 text-ink"
      >
        <div className="space-y-1 border-b border-ink/[0.06] pb-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink">今日计划</span>
            <span className="tabular-nums font-mono text-[10px] text-muted">
              {todayKey}
            </span>
          </div>
          <p className="tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-muted">
            <span>
              盒 {boxesDone}/{boxesTotal}
            </span>
            <span aria-hidden="true" className="opacity-45">
              ·
            </span>
            <span>DDL {activeDeadlines.length}</span>
            <span aria-hidden="true" className="opacity-45">
              ·
            </span>
            <span>
              待办 {todayTodos.length - pendingTodoCount}/{todayTodos.length}
            </span>
            {coach.dueReviewItems.length > 0 && (
              <>
                <span aria-hidden="true" className="opacity-45">
                  ·
                </span>
                <span className="font-medium text-accent">
                  回炉 {coach.dueReviewItems.length}
                </span>
              </>
            )}
          </p>
          {icsExportTip && (
            <p className="pt-0.5 text-[11px] font-medium text-accent">
              {icsExportTip}
            </p>
          )}
        </div>

        {coachSection}
        {deadlineSection}
        {todoSection}
      </div>
    );
  }

  return (
    <div
      data-agent-plan-page="true"
      data-agent-plan-layout="page"
      className="min-h-full w-full bg-canvas text-ink"
    >
      <div
        className={`mx-auto w-full max-w-6xl space-y-4 px-3.5 pb-10 sm:px-6 ${
          embeddedInAgent ? 'pt-3' : 'pt-4 sm:pt-5'
        }`}
      >
        <header className="border-b border-border/80 pb-3">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0 space-y-1">
              {!embeddedInAgent ? (
                <h1
                  className="truncate text-xl tracking-tight text-ink sm:text-2xl"
                  style={{ fontFamily: 'var(--font-display)', fontWeight: 600 }}
                >
                  今日计划
                </h1>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-ink">
                    今日计划 · {todayKey}
                  </span>
                  {onBackToChat && (
                    <button
                      type="button"
                      data-plan-back-chat-btn="true"
                      onClick={onBackToChat}
                      className="inline-flex items-center gap-1 rounded-lg bg-surface px-2 py-1 text-[11px] font-medium text-accent transition-colors hover:bg-accent-soft"
                    >
                      <ArrowLeft className="h-3 w-3" />
                      <span>返回对话</span>
                    </button>
                  )}
                </div>
              )}
              <p className="tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                {!embeddedInAgent && (
                  <>
                    <span>{todayKey}</span>
                    <span aria-hidden="true" className="opacity-45">
                      ·
                    </span>
                  </>
                )}
                <span>
                  学习盒 {boxesDone}/{boxesTotal}
                </span>
                <span aria-hidden="true" className="opacity-45">
                  ·
                </span>
                <span>{activeDeadlines.length} 个进行中 DDL</span>
                <span aria-hidden="true" className="opacity-45">
                  ·
                </span>
                <span>
                  待办 {todayTodos.length - pendingTodoCount}/{todayTodos.length}
                </span>
                {coach.dueReviewItems.length > 0 && (
                  <>
                    <span aria-hidden="true" className="opacity-45">
                      ·
                    </span>
                    <span className="font-medium text-accent">
                      {coach.dueReviewItems.length} 道到期回炉
                    </span>
                  </>
                )}
              </p>
            </div>

            {!embeddedInAgent && (
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-plan-open-agent-btn="true"
                  onClick={() => onOpenAgent('general')}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-ink/12 bg-surface/75 px-3 text-xs font-medium text-ink transition-colors hover:border-accent/40 hover:bg-surface"
                >
                  <Sparkles className="h-3.5 w-3.5 text-accent" />
                  <span>打开 {agentName} 对话</span>
                  <ArrowRight className="h-3.5 w-3.5 text-muted" />
                </button>
              </div>
            )}
          </div>

          {icsExportTip && (
            <p className="mt-2 text-xs font-medium text-accent">
              {icsExportTip}
            </p>
          )}
        </header>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start">
          {/* 左栏（桌面 7 列）：确定性今日学习盒 + 游标推进一步 + 本周三率摘要 */}
          <div className="min-w-0 rounded-2xl border border-border/80 bg-surface/25 p-3.5 sm:p-4 lg:col-span-7">
            {coachSection}
          </div>

          {/* 右栏（桌面 5 列）：DDL 倒计时 + 今日复习待办 */}
          <div className="min-w-0 space-y-4 lg:col-span-5">
            {deadlineSection}
            {todoSection}
          </div>
        </div>
      </div>
    </div>
  );
};

const StandaloneAgentPlanPage: React.FC<AgentPlanPageProps> = ({
  agentName,
  planRevision,
  bridge,
  onOpenReviewModal,
  onOpenDiagnosticModal,
  onOpenToolboxModal,
  onStartEveningReport,
  onOpenAgent,
  layout = 'page',
  todayKey: todayKeyOverride,
  embeddedInAgent = false,
  onBackToChat
}) => {
  const liveTodayKey = useLiveTodayKey();
  const todayKey = todayKeyOverride ?? liveTodayKey;
  const [studyPlan, setStudyPlan] = useState<StudyPlanData>({
    deadlines: [],
    todos: [],
    updatedAt: ''
  });

  const coach = useCoachTrack({
    open: true,
    todayKey,
    planRevision,
    bridge
  });

  const refreshPlan = useCallback(async () => {
    const loaded = await loadStudyPlan();
    setStudyPlan(loaded);
  }, []);

  useEffect(() => {
    void refreshPlan();
  }, [refreshPlan, planRevision, todayKey]);

  return (
    <AgentPlanView
      agentName={agentName}
      bridge={bridge}
      todayKey={todayKey}
      layout={layout}
      embeddedInAgent={embeddedInAgent}
      coach={coach}
      studyPlan={studyPlan}
      onStudyPlanChange={setStudyPlan}
      onOpenReviewModal={onOpenReviewModal}
      onOpenDiagnosticModal={onOpenDiagnosticModal}
      onOpenToolboxModal={onOpenToolboxModal}
      onStartEveningReport={onStartEveningReport}
      onOpenAgent={onOpenAgent}
      onBackToChat={onBackToChat}
    />
  );
};

export const AgentPlanPage: React.FC<AgentPlanPageProps> = (props) => {
  if (
    props.sharedCoach &&
    props.sharedStudyPlan &&
    props.onSharedStudyPlanChange
  ) {
    return (
      <AgentPlanView
        agentName={props.agentName}
        bridge={props.bridge}
        todayKey={props.todayKey ?? getLocalDateKey()}
        layout={props.layout ?? 'page'}
        embeddedInAgent={props.embeddedInAgent ?? false}
        coach={props.sharedCoach}
        studyPlan={props.sharedStudyPlan}
        onStudyPlanChange={props.onSharedStudyPlanChange}
        onOpenReviewModal={props.onOpenReviewModal}
        onOpenToolboxModal={props.onOpenToolboxModal}
        onStartEveningReport={props.onStartEveningReport}
        onOpenAgent={props.onOpenAgent}
        onBackToChat={props.onBackToChat}
      />
    );
  }

  return <StandaloneAgentPlanPage {...props} />;
};
