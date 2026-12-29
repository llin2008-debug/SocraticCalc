/**
 * PersonalAgent 左侧栏「确定性今日学习盒 + 游标推进一步 + 本周三率摘要」组件
 * - 复用阶段 1 的 buildCoachScheduleIcs 导出带精确时段与闹钟的 .ics
 * - 严格保持轻量紧凑，移动端 (< 768px) 随父计划栏默认折叠
 */

import React, { useState } from 'react';
import {
  Archive,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Flame,
  Lock,
  Play,
  Plus,
  ShieldAlert,
  SlidersHorizontal
} from 'lucide-react';
import { resolveDiagnosticCardInitialState } from '../../lib/coach/boxScheduler';
import { formatCoachCompactText } from '../../lib/coach/coachContextBuilder';
import type {
  CoachJournalRecord,
  CoachState,
  CoachWeekPlan,
  WeeklyAuditSummary
} from '../../types/coach';

export interface CoachPlanSectionProps {
  todayJournal: CoachJournalRecord | null;
  coachState: CoachState | null;
  weekPlan: CoachWeekPlan | null;
  weeklyAudit: WeeklyAuditSummary | null;
  dueReviewCount: number;
  activeLockCount: number;
  highPressureMode: boolean;
  onToggleBoxDone: (boxId: string) => void;
  onStepCourseCursor: (subjectId: string) => void;
  onToggleHighPressure: (next: boolean) => void;
  onOpenReviewModal: () => void;
  onOpenDiagnosticModal?: () => void;
  onOpenImportModal: () => void;
  onExportCoachIcs: () => void;
  onTriggerEveningReport: () => void;
  onTriggerWeeklyRollover: () => void;
}

function fmtPct(rate: number | null | undefined): string {
  if (rate === null || rate === undefined) return '—';
  return `${Math.round(rate * 100)}%`;
}

export const CoachPlanSection: React.FC<CoachPlanSectionProps> = ({
  todayJournal,
  coachState,
  weekPlan,
  weeklyAudit,
  dueReviewCount,
  activeLockCount,
  highPressureMode,
  onToggleBoxDone,
  onStepCourseCursor,
  onToggleHighPressure,
  onOpenReviewModal,
  onOpenDiagnosticModal,
  onOpenImportModal,
  onExportCoachIcs,
  onTriggerEveningReport,
  onTriggerWeeklyRollover
}) => {
  const [confirmRolloverOpen, setConfirmRolloverOpen] = useState(false);
  const [bottleneckExpanded, setBottleneckExpanded] = useState(false);
  const [expandedBoxIds, setExpandedBoxIds] = useState<Record<string, boolean>>(
    {}
  );
  const boxes = todayJournal?.planBoxes ?? [];
  const courses = coachState ? Object.values(coachState.courses) : [];
  const formattedBottleneck = weekPlan?.bottleneck
    ? formatCoachCompactText(weekPlan.bottleneck)
    : '';
  const bottleneckCollapsible =
    formattedBottleneck.length > 42 || formattedBottleneck.includes('\n');

  const toggleBoxExpanded = (boxId: string) => {
    setExpandedBoxIds((prev) => ({ ...prev, [boxId]: !prev[boxId] }));
  };

  return (
    <section
      data-coach-plan-section="true"
      className="space-y-3 border-b border-ink/[0.06] pb-4"
    >
      {/* 顶行：周次/档位 + 快捷操作 */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
          <Flame className="h-3.5 w-3.5 text-accent" />
          <span>今日学习盒</span>
          {weekPlan && (
            <span className="rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] text-accent">
              {weekPlan.weekCode} · {coachState?.tier.current ?? 'B'}档
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            data-coach-export-ics-btn="true"
            onClick={onExportCoachIcs}
            title="导出带精准时段与 21:30 提醒的教练日历 (.ics)"
            className="inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-[11px] text-muted hover:bg-surface hover:text-ink"
          >
            <CalendarClock className="h-3 w-3" />
            <span>日历</span>
          </button>
          <button
            type="button"
            data-coach-import-btn="true"
            onClick={onOpenImportModal}
            title="排课与考试配置、考前禁读锁与 D:\seu 导入导出"
            className="inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-[11px] text-muted hover:bg-surface hover:text-ink"
          >
            <SlidersHorizontal className="h-3 w-3" />
            <span>排课/锁</span>
            {activeLockCount > 0 && (
              <span className="inline-flex items-center gap-0.5 rounded bg-rose-500/12 px-1 text-[9px] text-rose-700 dark:text-rose-300">
                <Lock className="h-2.5 w-2.5" />
                {activeLockCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* 本周唯一瓶颈（外层容器承载内边距，内层纯文本块承载 line-clamp，彻底避免第 3 行被 padding 裁切腰斩） */}
      {formattedBottleneck && (
        <div
          data-coach-bottleneck-card="true"
          className="rounded-xl bg-surface/65 px-2.5 py-2 text-[11px] leading-relaxed text-ink/85"
        >
          <p
            data-coach-bottleneck-text="true"
            className={
              bottleneckExpanded
                ? 'whitespace-pre-wrap break-words'
                : 'line-clamp-2 break-words'
            }
          >
            <span className="font-semibold text-accent">瓶颈：</span>
            {formattedBottleneck}
          </p>
          {bottleneckCollapsible && (
            <button
              type="button"
              data-coach-bottleneck-toggle="true"
              aria-expanded={bottleneckExpanded}
              onClick={() => setBottleneckExpanded((v) => !v)}
              className="mt-1 inline-flex items-center gap-0.5 text-[10px] font-medium text-accent/90 transition-colors hover:text-accent"
            >
              <span>{bottleneckExpanded ? '收起' : '展开全文'}</span>
              {bottleneckExpanded ? (
                <ChevronUp className="h-3 w-3" />
              ) : (
                <ChevronDown className="h-3 w-3" />
              )}
            </button>
          )}
        </div>
      )}

      {/* 今日闭卷诊断入口（由教练轨自动同步至目标日期 Journal.diagnosticPrompt） */}
      {todayJournal?.diagnosticPrompt && onOpenDiagnosticModal && (() => {
        const prompt = todayJournal.diagnosticPrompt;
        const initState = resolveDiagnosticCardInitialState({
          messageId: prompt.messageId,
          firstDiagnosticMessageIdOfDate: prompt.messageId,
          actual: todayJournal.actual
        });
        const savedDiags = initState.initialDiagnostics;
        const isCompleted = Boolean(
          savedDiags?.some((d) => d.score !== null || d.mode !== 'not_done')
        );
        const totalScore = isCompleted
          ? savedDiags!.reduce((sum, d) => sum + (d.score ?? 0), 0)
          : 0;
        const totalMax = isCompleted
          ? savedDiags!.reduce((sum, d) => sum + d.maxScore, 0)
          : 20;

        return (
          <div
            data-coach-diagnostic-entry="true"
            className="flex items-center justify-between gap-2 rounded-xl border border-ink/10 bg-canvas px-2.5 py-2 text-xs"
          >
            <div className="flex min-w-0 flex-1 items-start gap-2">
              <ClipboardCheck
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  isCompleted
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-accent'
                }`}
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium text-ink">
                    今日闭卷诊断（10 分钟）
                  </span>
                  {isCompleted && (
                    <span
                      data-coach-diagnostic-score-badge="true"
                      className="tabular-nums rounded-full bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300"
                    >
                      ✓ 已完成 {totalScore}/{totalMax}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                  {isCompleted
                    ? '成绩已同步至教练实绩，可点击查看解析或修改'
                    : '闭卷计时作答，提交自动同步至教练轨'}
                </p>
              </div>
            </div>

            <button
              type="button"
              data-coach-open-diagnostic-btn="true"
              onClick={onOpenDiagnosticModal}
              className="sc-pressable inline-flex shrink-0 items-center gap-1 rounded-lg bg-accent-soft px-2 py-1 text-[10px] font-semibold text-accent hover:bg-accent/15"
            >
              {isCompleted ? (
                <span>查看/修改</span>
              ) : (
                <>
                  <Play className="h-2.5 w-2.5" />
                  <span>开始诊断</span>
                </>
              )}
            </button>
          </div>
        );
      })()}

      {/* 确定性今日盒子列表 */}
      {boxes.length === 0 ? (
        <p className="text-[11px] text-muted">
          今日未排学习盒（考试 / 休整日），仅保留晚间复盘。
        </p>
      ) : (
        <div className="space-y-1.5">
          {boxes.map((box) => {
            const actual = todayJournal?.actual.boxResults.find(
              (r) => r.boxId === box.id
            );
            const isDone = actual?.status === 'done';
            const isBoxExpanded = Boolean(expandedBoxIds[box.id]);
            const formattedBody = formatCoachCompactText(box.body);
            const formattedStarter = box.starter
              ? formatCoachCompactText(box.starter)
              : '';
            const formattedCriteria = box.criteria
              ? formatCoachCompactText(box.criteria)
              : '';
            const hasExpandableDetail =
              formattedBody.length > 42 ||
              Boolean(formattedStarter) ||
              Boolean(formattedCriteria);
            return (
              <div
                key={box.id}
                data-coach-box-item={box.id}
                className="rounded-xl border border-ink/10 bg-canvas px-2.5 py-2 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-start gap-2">
                    <button
                      type="button"
                      aria-label={
                        isDone
                          ? `取消完成 ${box.title}`
                          : `标记完成 ${box.title}`
                      }
                      onClick={() => onToggleBoxDone(box.id)}
                      className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                        isDone
                          ? 'border-emerald-600 bg-emerald-600 text-white'
                          : 'border-ink/25 bg-surface hover:border-accent/55'
                      }`}
                    >
                      {isDone && <Check className="h-3 w-3" />}
                    </button>
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => onToggleBoxDone(box.id)}
                        className={`block w-full text-left font-medium ${
                          isDone ? 'text-muted line-through' : 'text-ink'
                        }`}
                      >
                        {box.title}
                      </button>
                      <p
                        title={isBoxExpanded ? undefined : formattedBody}
                        className={`mt-0.5 text-[11px] leading-relaxed text-muted ${
                          isBoxExpanded
                            ? 'whitespace-pre-wrap break-words'
                            : 'line-clamp-2 break-words'
                        }`}
                      >
                        {formattedBody}
                      </p>
                      {isBoxExpanded && (
                        <div className="mt-1.5 space-y-0.5 border-t border-ink/[0.06] pt-1.5 text-[10px] leading-relaxed text-muted">
                          {formattedStarter && (
                            <p className="break-words">
                              <span className="font-medium text-ink/75">
                                起手：
                              </span>
                              {formattedStarter}
                            </p>
                          )}
                          {formattedCriteria && (
                            <p className="break-words">
                              <span className="font-medium text-ink/75">
                                验收：
                              </span>
                              {formattedCriteria}
                            </p>
                          )}
                        </div>
                      )}
                      {hasExpandableDetail && (
                        <button
                          type="button"
                          data-coach-box-detail-toggle={box.id}
                          aria-expanded={isBoxExpanded}
                          onClick={() => toggleBoxExpanded(box.id)}
                          className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] font-medium text-muted/90 transition-colors hover:text-accent"
                        >
                          <span>{isBoxExpanded ? '收起详情' : '详情'}</span>
                          {isBoxExpanded ? (
                            <ChevronUp className="h-2.5 w-2.5" />
                          ) : (
                            <ChevronDown className="h-2.5 w-2.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {box.kind === 'review' && dueReviewCount > 0 && (
                    <button
                      type="button"
                      data-coach-open-review-btn="true"
                      onClick={onOpenReviewModal}
                      className="inline-flex shrink-0 items-center gap-0.5 rounded-lg bg-accent-soft px-2 py-1 text-[10px] font-semibold text-accent hover:bg-accent/15"
                    >
                      <Play className="h-2.5 w-2.5" />
                      <span>回炉({dueReviewCount})</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 快捷推游标（+1） */}
      {courses.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {courses.slice(0, 4).map((c) => (
            <button
              key={c.subjectId}
              type="button"
              onClick={() => onStepCourseCursor(c.subjectId)}
              title={`点击将「${c.name} · ${c.ch}」习题游标 +1（当前 #${c.cursor}）`}
              className="inline-flex items-center gap-1 rounded-lg border border-ink/10 bg-canvas px-2 py-0.5 text-[10px] text-muted hover:border-accent/40 hover:text-ink"
            >
              <span className="font-medium text-ink">{c.name}</span>
              <span className="max-w-[90px] truncate">{c.ch}</span>
              <span className="font-mono text-accent">#{c.cursor}</span>
              <Plus className="h-2.5 w-2.5 text-accent" />
            </button>
          ))}
        </div>
      )}

      {/* 本周三率摘要 + 高压保底 + 晚间汇报 / 封存滚周 */}
      <div className="rounded-xl border border-ink/10 bg-surface/50 px-2.5 py-2 space-y-2">
        <div className="grid grid-cols-3 gap-1 text-center text-[10px]">
          <div>
            <div className="text-muted">完成率</div>
            <div
              className={`font-mono text-xs font-semibold ${
                weeklyAudit?.completionMet === false
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-ink'
              }`}
            >
              {fmtPct(weeklyAudit?.completionRate)}
            </div>
          </div>
          <div>
            <div className="text-muted">独立诊断</div>
            <div
              className={`font-mono text-xs font-semibold ${
                weeklyAudit?.diagMet === false
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-ink'
              }`}
            >
              {fmtPct(weeklyAudit?.diagIndependentRate)}
            </div>
          </div>
          <div>
            <div className="text-muted">回炉率</div>
            <div
              className={`font-mono text-xs font-semibold ${
                weeklyAudit?.reviewMet === false
                  ? 'text-amber-700 dark:text-amber-300'
                  : 'text-ink'
              }`}
            >
              {fmtPct(weeklyAudit?.reviewRate)}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-ink/10 pt-1.5">
          <label className="inline-flex cursor-pointer items-center gap-1 text-[10px] text-muted hover:text-ink">
            <input
              type="checkbox"
              checked={highPressureMode}
              onChange={(e) => onToggleHighPressure(e.target.checked)}
              className="h-3 w-3 accent-amber-600"
            />
            <ShieldAlert className="h-3 w-3 text-amber-600" />
            <span>高压保底</span>
          </label>

          <div className="flex items-center gap-1">
            <button
              type="button"
              data-coach-quick-report-btn="true"
              onClick={onTriggerEveningReport}
              className="rounded-lg bg-accent px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-accent-hover"
            >
              晚间汇报
            </button>
            <button
              type="button"
              data-coach-rollover-week-btn="true"
              onClick={() => setConfirmRolloverOpen((v) => !v)}
              title="周日审计完成后封存本周教练线程并开启下周"
              className="inline-flex items-center gap-0.5 rounded-lg border border-ink/15 bg-canvas px-1.5 py-0.5 text-[10px] font-medium text-muted hover:text-ink"
            >
              <Archive className="h-2.5 w-2.5" />
              <span>滚周</span>
            </button>
          </div>
        </div>

        {confirmRolloverOpen && (
          <div
            data-coach-rollover-confirm="true"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 py-1.5 text-[10px] text-amber-900 dark:text-amber-200"
          >
            <span>
              确认封存 {weekPlan?.weekCode ?? '本周'} 为只读周报并开启下周？
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                data-coach-rollover-confirm-yes="true"
                onClick={() => {
                  setConfirmRolloverOpen(false);
                  onTriggerWeeklyRollover();
                }}
                className="rounded-md bg-amber-600 px-2 py-0.5 font-semibold text-white hover:bg-amber-700"
              >
                确认封存
              </button>
              <button
                type="button"
                onClick={() => setConfirmRolloverOpen(false)}
                className="rounded-md border border-amber-500/30 bg-canvas px-1.5 py-0.5 text-amber-800 dark:text-amber-300"
              >
                取消
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
