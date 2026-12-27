/**
 * PersonalAgent 全屏工作台左侧计划栏（确定性今日学习盒 + DDL 倒计时 + 今日复习待办）
 */

import React, { useState } from 'react';
import {
  ArrowRight,
  CalendarClock,
  Check,
  Download,
  ListTodo,
  Plus,
  Trash2
} from 'lucide-react';
import {
  addDaysToDateKey,
  computeDaysUntilDeadline
} from '../../lib/db/studyPlanRepo';
import type { PersonalAgentHostBridge } from '../../lib/agent/personalAgentTools';
import type {
  CoachJournalRecord,
  CoachState,
  CoachWeekPlan,
  WeeklyAuditSummary
} from '../../types/coach';
import type {
  DailyTodoItem,
  DeadlinePriority,
  StudyDeadlineItem
} from '../../types/personalAgent';
import { CoachPlanSection } from './CoachPlanSection';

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

export interface AgentPlanSidebarProps {
  agentName: string;
  todayKey: string;
  todayJournal: CoachJournalRecord | null;
  coachState: CoachState | null;
  weekPlan: CoachWeekPlan | null;
  weeklyAudit: WeeklyAuditSummary | null;
  dueReviewCount: number;
  activeLockCount: number;
  highPressureMode: boolean;
  activeDeadlines: StudyDeadlineItem[];
  todayTodos: DailyTodoItem[];
  pendingTodoCount: number;
  icsExportTip: string;
  bridge: PersonalAgentHostBridge;
  onToggleBoxDone: (boxId: string) => void;
  onStepCourseCursor: (subjectId: string) => void;
  onToggleHighPressure: (next: boolean) => void;
  onOpenReviewModal: () => void;
  onOpenImportModal: () => void;
  onExportCoachIcs: () => void;
  onTriggerEveningReport: () => void;
  onTriggerWeeklyRollover: () => void;
  onExportPlanIcs: () => void;
  onAddDeadline: (payload: {
    title: string;
    dueDate: string;
    priority: DeadlinePriority;
  }) => Promise<void> | void;
  onToggleDeadline: (id: string) => void;
  onDeleteDeadline: (id: string) => void;
  onAddTodo: (title: string) => Promise<void> | void;
  onToggleTodo: (id: string) => void;
  onDeleteTodo: (id: string) => void;
}

export const AgentPlanSidebar: React.FC<AgentPlanSidebarProps> = ({
  agentName,
  todayKey,
  todayJournal,
  coachState,
  weekPlan,
  weeklyAudit,
  dueReviewCount,
  activeLockCount,
  highPressureMode,
  activeDeadlines,
  todayTodos,
  pendingTodoCount,
  icsExportTip,
  bridge,
  onToggleBoxDone,
  onStepCourseCursor,
  onToggleHighPressure,
  onOpenReviewModal,
  onOpenImportModal,
  onExportCoachIcs,
  onTriggerEveningReport,
  onTriggerWeeklyRollover,
  onExportPlanIcs,
  onAddDeadline,
  onToggleDeadline,
  onDeleteDeadline,
  onAddTodo,
  onToggleTodo,
  onDeleteTodo
}) => {
  const [newDdlOpen, setNewDdlOpen] = useState(false);
  const [newDdlTitle, setNewDdlTitle] = useState('');
  const [newDdlDate, setNewDdlDate] = useState(() =>
    addDaysToDateKey(todayKey, 7)
  );
  const [newDdlPriority, setNewDdlPriority] = useState<DeadlinePriority>('high');
  const [newTodoTitle, setNewTodoTitle] = useState('');

  const handleSubmitDeadline = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newDdlTitle.trim();
    if (!title) return;
    await onAddDeadline({
      title,
      dueDate: newDdlDate || addDaysToDateKey(todayKey, 7),
      priority: newDdlPriority
    });
    setNewDdlTitle('');
    setNewDdlOpen(false);
  };

  const handleSubmitTodo = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTodoTitle.trim();
    if (!title) return;
    await onAddTodo(title);
    setNewTodoTitle('');
  };

  return (
    <aside
      data-personal-agent-plan-column="true"
      className="flex max-h-[42vh] min-h-0 flex-col gap-5 overflow-y-auto border-b border-ink/[0.06] bg-surface/25 p-4 lg:max-h-none lg:w-[340px] lg:shrink-0 lg:border-b-0 lg:border-r"
    >
      {/* 确定性今日学习盒 + 游标推进一步 + 本周三率摘要 */}
      <CoachPlanSection
        todayJournal={todayJournal}
        coachState={coachState}
        weekPlan={weekPlan}
        weeklyAudit={weeklyAudit}
        dueReviewCount={dueReviewCount}
        activeLockCount={activeLockCount}
        highPressureMode={highPressureMode}
        onToggleBoxDone={onToggleBoxDone}
        onStepCourseCursor={onStepCourseCursor}
        onToggleHighPressure={onToggleHighPressure}
        onOpenReviewModal={onOpenReviewModal}
        onOpenImportModal={onOpenImportModal}
        onExportCoachIcs={onExportCoachIcs}
        onTriggerEveningReport={onTriggerEveningReport}
        onTriggerWeeklyRollover={onTriggerWeeklyRollover}
      />

      {/* DDL 倒计时板块 */}
      <section className="space-y-2.5">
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
                onClick={onExportPlanIcs}
                title="将未完成 DDL 与待办导出为 .ics 日历文件（可导入手机系统日历）"
                className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
              >
                <Download className="h-3 w-3" />
                <span>导出 .ics</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setNewDdlOpen((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
            >
              <Plus className="h-3 w-3" />
              <span>新增</span>
            </button>
          </div>
        </div>
        {icsExportTip && (
          <p className="text-[11px] font-medium text-accent">{icsExportTip}</p>
        )}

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
                      onClick={() => onToggleDeadline(ddl.id)}
                      className="rounded-md p-1 text-muted hover:bg-surface hover:text-[var(--success)]"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="删除 DDL"
                      onClick={() => onDeleteDeadline(ddl.id)}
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

      {/* 今日复习待办清单 */}
      <section className="space-y-2.5 border-t border-ink/[0.06] pt-4">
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
                  onChange={() => onToggleTodo(todo.id)}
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
                  onClick={() => onDeleteTodo(todo.id)}
                  className="rounded p-0.5 text-muted opacity-0 transition-opacity hover:text-rose-600 group-hover:opacity-100"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </aside>
  );
};
