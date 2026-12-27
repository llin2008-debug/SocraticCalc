/**
 * PersonalAgent 输入框正上方的 L3 高危操作待确认栏（单条直接确认 / 多条可展开逐项处理）
 */

import React from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Loader2
} from 'lucide-react';
import {
  formatConfirmActionShortLabel,
  type PendingConfirmEntry
} from '../../lib/agent/personalAgentPendingActions';

export interface AgentPendingConfirmBarProps {
  entries: ReadonlyArray<PendingConfirmEntry>;
  summary: string;
  expanded: boolean;
  busy: boolean;
  onToggleExpanded: () => void;
  onConfirmEntries: (entries: ReadonlyArray<PendingConfirmEntry>) => void;
  onDismissEntries: (entries: ReadonlyArray<PendingConfirmEntry>) => void;
}

export const AgentPendingConfirmBar: React.FC<AgentPendingConfirmBarProps> = ({
  entries,
  summary,
  expanded,
  busy,
  onToggleExpanded,
  onConfirmEntries,
  onDismissEntries
}) => {
  if (entries.length === 0) return null;

  return (
    <div
      data-agent-pending-bar="true"
      role="region"
      aria-label="待确认高危操作栏"
      className="mx-3.5 mb-2 shrink-0 rounded-2xl border border-amber-500/40 bg-amber-500/[0.09] px-3 py-2.5 shadow-sm"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <p
            data-agent-pending-summary="true"
            className="min-w-0 text-xs font-semibold leading-5 text-ink"
          >
            {summary}
          </p>
        </div>

        {entries.length > 1 && (
          <button
            type="button"
            data-pending-bar-expand="true"
            aria-expanded={expanded}
            onClick={onToggleExpanded}
            className="inline-flex shrink-0 items-center gap-0.5 rounded-lg px-2 py-1 text-[11px] font-medium text-amber-800 transition-colors hover:bg-amber-500/15 dark:text-amber-300"
          >
            <span>{expanded ? '收起' : `逐项 (${entries.length})`}</span>
            {expanded ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        )}
      </div>

      {entries.length > 1 && expanded && (
        <div className="mt-2 max-h-[26vh] space-y-1.5 overflow-y-auto border-t border-amber-500/20 pt-2">
          {entries.map((entry) => {
            const isGuide = entry.confirm.kind === 'trigger_study_guide';
            return (
              <div
                key={`${entry.msgId}::${entry.eventId}`}
                data-pending-bar-item={entry.confirm.kind}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-canvas/90 px-2.5 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-ink">
                    {formatConfirmActionShortLabel(entry.confirm)}
                  </p>
                  <p className="truncate text-[11px] text-muted">
                    {entry.confirm.summary}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onConfirmEntries([entry])}
                    className={`inline-flex min-h-[36px] items-center justify-center rounded-lg px-2.5 text-xs font-medium text-white transition-colors disabled:opacity-50 ${
                      isGuide ? 'sc-btn-primary' : 'bg-rose-600 hover:bg-rose-700'
                    }`}
                  >
                    确认
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onDismissEntries([entry])}
                    className="inline-flex min-h-[36px] items-center justify-center rounded-lg border border-border bg-canvas px-2.5 text-xs font-medium text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-50"
                  >
                    取消
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="mt-2.5 flex items-center gap-2">
        {entries.length === 1 ? (
          <>
            <button
              type="button"
              data-pending-bar-confirm="true"
              disabled={busy}
              onClick={() => onConfirmEntries(entries)}
              className={`inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-white shadow-sm transition-colors disabled:opacity-50 ${
                entries[0].confirm.kind === 'trigger_study_guide'
                  ? 'sc-btn-primary'
                  : 'bg-rose-600 hover:bg-rose-700'
              }`}
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              <span>{busy ? '执行中…' : '确认执行'}</span>
            </button>
            <button
              type="button"
              data-pending-bar-dismiss="true"
              disabled={busy}
              onClick={() => onDismissEntries(entries)}
              className="inline-flex min-h-[40px] shrink-0 items-center justify-center rounded-xl border border-border bg-canvas px-4 text-xs font-medium text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-50"
            >
              取消
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              data-pending-bar-confirm-all="true"
              disabled={busy}
              onClick={() => onConfirmEntries(entries)}
              className={`inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-white shadow-sm transition-colors disabled:opacity-50 ${
                entries.every((e) => e.confirm.kind === 'trigger_study_guide')
                  ? 'sc-btn-primary'
                  : 'bg-rose-600 hover:bg-rose-700'
              }`}
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              <span>{busy ? '正在执行…' : `全部确认执行 (${entries.length})`}</span>
            </button>
            <button
              type="button"
              data-pending-bar-dismiss-all="true"
              disabled={busy}
              onClick={() => onDismissEntries(entries)}
              className="inline-flex min-h-[40px] shrink-0 items-center justify-center rounded-xl border border-border bg-canvas px-3.5 text-xs font-medium text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-50"
            >
              全部取消
            </button>
          </>
        )}
      </div>
    </div>
  );
};
