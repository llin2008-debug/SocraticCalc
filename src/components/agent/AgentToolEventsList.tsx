/**
 * PersonalAgent 气泡内工具调用事件卡片列表（含 L3 待确认内联卡片与 L2 撤销按钮）
 * - 常规工具事件默认折叠为单行轻量胶囊（执行中仅在胶囊内展示当前进度，避免一长串刷屏）
 * - L3 待确认操作卡片始终外露在折叠区外，确保不会漏点确认
 */

import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Loader2,
  Undo2,
  Wrench
} from 'lucide-react';
import type { PersonalAgentHostBridge } from '../../lib/agent/personalAgentTools';
import type { PersonalAgentToolEvent } from '../../types/personalAgent';

export interface AgentToolEventsListProps {
  events: PersonalAgentToolEvent[];
  msgId?: string;
  busyPendingAction: boolean;
  bridge: PersonalAgentHostBridge;
  onConfirmEvent: (msgId: string, ev: PersonalAgentToolEvent) => void;
  onDismissConfirm: (msgId: string, ev: PersonalAgentToolEvent) => void;
  onUndoEvent: (msgId: string, ev: PersonalAgentToolEvent) => void;
}

export const AgentToolEventsList: React.FC<AgentToolEventsListProps> = ({
  events,
  msgId,
  busyPendingAction,
  bridge,
  onConfirmEvent,
  onDismissConfirm,
  onUndoEvent
}) => {
  const [expanded, setExpanded] = useState(false);

  if (!events || events.length === 0) return null;

  const awaitingConfirmEvents = events.filter(
    (ev) => ev.status === 'awaiting_confirm' && Boolean(ev.confirm) && Boolean(msgId)
  );
  const regularEvents = events.filter(
    (ev) => !(ev.status === 'awaiting_confirm' && Boolean(ev.confirm) && Boolean(msgId))
  );

  const runningEvent = regularEvents.find((ev) => ev.status === 'running');
  const errorCount = regularEvents.filter((ev) => ev.status === 'error').length;
  const doneCount = regularEvents.filter(
    (ev) => ev.status === 'done' || ev.status === 'confirmed'
  ).length;
  const undoableCount = msgId
    ? regularEvents.filter((ev) => Boolean(ev.undo) && ev.status === 'done').length
    : 0;

  return (
    <div className="mb-2 space-y-1.5">
      {regularEvents.length > 0 && (
        <div data-agent-tool-group="true">
          <button
            type="button"
            data-agent-tool-group-toggle="true"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex max-w-full items-center gap-1.5 rounded-xl border border-ink/12 bg-surface/75 px-2.5 py-1 text-[11px] font-medium text-ink/85 transition-colors hover:border-accent/35 hover:bg-surface"
          >
            {runningEvent ? (
              <Loader2 className="h-3 w-3 shrink-0 animate-spin text-accent" />
            ) : errorCount > 0 ? (
              <AlertTriangle className="h-3 w-3 shrink-0 text-rose-500" />
            ) : (
              <Wrench className="h-3 w-3 shrink-0 text-accent" />
            )}
            <span className="truncate">
              {runningEvent
                ? `${runningEvent.label}（${doneCount}/${regularEvents.length}）`
                : regularEvents.length === 1
                  ? `已调用 1 项工具 · ${regularEvents[0].label}`
                  : `已调用 ${regularEvents.length} 项工具（成功 ${doneCount}/${regularEvents.length}）`}
            </span>
            {errorCount > 0 && (
              <span className="shrink-0 rounded-md bg-rose-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                {errorCount} 异常
              </span>
            )}
            {undoableCount > 0 && !expanded && (
              <span className="shrink-0 text-[10px] text-muted">可撤销</span>
            )}
            <ChevronDown
              className={`h-3 w-3 shrink-0 text-muted transition-transform duration-200 ${
                expanded ? 'rotate-180' : 'rotate-0'
              }`}
            />
          </button>

          {expanded && (
            <div className="mt-1.5 space-y-1.5 rounded-xl border border-ink/10 bg-surface/50 p-2">
              {regularEvents.map((ev) => (
                <div
                  key={ev.id}
                  data-agent-tool-event={ev.toolName}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-canvas/80 px-2.5 py-1.5 text-[11px]"
                >
                  <span className="flex min-w-0 items-center gap-1.5 text-ink/85">
                    {ev.status === 'running' ? (
                      <Loader2 className="h-3 w-3 shrink-0 animate-spin text-accent" />
                    ) : ev.status === 'error' ? (
                      <AlertTriangle className="h-3 w-3 shrink-0 text-rose-500" />
                    ) : (
                      <CheckCircle2 className="h-3 w-3 shrink-0 text-[var(--success)]" />
                    )}
                    <span className="truncate font-medium">{ev.label}</span>
                    {ev.autoExecuted && (
                      <span
                        data-agent-auto-executed-badge="true"
                        className="shrink-0 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-300"
                      >
                        已自动执行
                      </span>
                    )}
                    <span className="truncate text-muted">· {ev.summary}</span>
                  </span>

                  <span className="flex shrink-0 items-center gap-1.5">
                    {ev.navigateTo && (
                      <button
                        type="button"
                        onClick={() => {
                          if (ev.navigateTo?.sessionId) {
                            bridge.onSelectSession(ev.navigateTo.sessionId);
                          } else if (ev.navigateTo?.tab) {
                            bridge.onNavigateTab(ev.navigateTo.tab);
                          }
                        }}
                        className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-medium text-accent hover:bg-accent-soft"
                      >
                        <span>{ev.navigateTo.label}</span>
                        <ArrowRight className="h-2.5 w-2.5" />
                      </button>
                    )}
                    {ev.undo && ev.status === 'done' && msgId && (
                      <button
                        type="button"
                        data-agent-undo-btn="true"
                        onClick={() => onUndoEvent(msgId, ev)}
                        className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
                      >
                        <Undo2 className="h-2.5 w-2.5" />
                        <span>撤销</span>
                      </button>
                    )}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {awaitingConfirmEvents.map((ev) => {
        if (!ev.confirm || !msgId) return null;
        const isPositiveAction =
          ev.confirm.kind === 'trigger_study_guide' ||
          ev.confirm.kind === 'rollover_coach_week';
        const acceptLabel =
          ev.confirm.kind === 'trigger_study_guide'
            ? '确认跳转生成'
            : ev.confirm.kind === 'rollover_coach_week'
              ? '确认封存并滚周'
              : '确认删除';
        return (
          <div
            key={ev.id}
            data-agent-confirm-card={ev.confirm.kind}
            className="rounded-xl border border-amber-500/35 bg-amber-500/[0.08] p-3 text-xs"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="font-semibold text-ink">{ev.label}</p>
                <p className="leading-relaxed text-muted">{ev.confirm.summary}</p>
                {ev.confirm.kind === 'delete_sessions' && (
                  <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-ink/85">
                    {ev.confirm.sessionTitles.slice(0, 5).map((t, i) => (
                      <li key={i} className="truncate">
                        {t}
                      </li>
                    ))}
                  </ul>
                )}
                {ev.confirm.kind === 'delete_mistakes' && (
                  <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-ink/85">
                    {ev.confirm.mistakeTopics.slice(0, 5).map((t, i) => (
                      <li key={i} className="truncate">
                        {t}
                      </li>
                    ))}
                  </ul>
                )}
                {ev.confirm.kind === 'delete_flashcards' && (
                  <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-ink/85">
                    {ev.confirm.flashcardFronts.slice(0, 5).map((t, i) => (
                      <li key={i} className="truncate">
                        {t}
                      </li>
                    ))}
                  </ul>
                )}
                {ev.confirm.kind === 'delete_rag_docs' && (
                  <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-ink/85">
                    {ev.confirm.docTitles.slice(0, 5).map((t, i) => (
                      <li key={i} className="truncate">
                        {t}
                      </li>
                    ))}
                  </ul>
                )}
                {ev.confirm.kind === 'delete_plugins' && (
                  <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-ink/85">
                    {ev.confirm.pluginNames.slice(0, 5).map((t, i) => (
                      <li key={i} className="truncate">
                        {t}
                      </li>
                    ))}
                  </ul>
                )}
                {ev.confirm.kind === 'delete_study_guides' && (
                  <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-ink/85">
                    {ev.confirm.guideTitles.slice(0, 5).map((t, i) => (
                      <li key={i} className="truncate">
                        {t}
                      </li>
                    ))}
                  </ul>
                )}
                <div className="grid grid-cols-2 gap-2 pt-2 sm:flex sm:items-center">
                  <button
                    type="button"
                    data-agent-confirm-dismiss="true"
                    disabled={busyPendingAction}
                    onClick={() => onDismissConfirm(msgId, ev)}
                    className="sc-pressable inline-flex min-h-[34px] items-center justify-center rounded-lg border border-border bg-canvas px-3 py-1 text-[11px] font-medium text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-50 sm:min-h-[30px]"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    data-agent-confirm-accept="true"
                    disabled={busyPendingAction}
                    onClick={() => onConfirmEvent(msgId, ev)}
                    className={`sc-pressable inline-flex min-h-[34px] items-center justify-center gap-1 rounded-lg px-3 py-1 text-[11px] font-medium text-white shadow-sm transition-colors disabled:opacity-50 sm:min-h-[30px] ${
                      isPositiveAction
                        ? 'sc-btn-primary'
                        : 'bg-rose-600 hover:bg-rose-700'
                    }`}
                  >
                    <Check className="h-3 w-3" />
                    <span>{acceptLabel}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};
