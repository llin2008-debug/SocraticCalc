/**
 * 今日闭卷诊断（10 分钟）专注弹窗（v3-personal）
 * - 供计划页「今日学习盒」一键开启闭卷计时做题，内部直接复用 CoachDiagnosticCard
 * - 默认开启 diagnosticOnly 专注模式，375px 手机开窗即见题面与倒计时
 */

import React, { useEffect } from 'react';
import { ClipboardCheck, X } from 'lucide-react';
import { resolveDiagnosticCardInitialState } from '../../lib/coach/boxScheduler';
import type {
  CoachDiagnosticActual,
  CoachJournalRecord
} from '../../types/coach';
import { CoachDiagnosticCard } from './CoachDiagnosticCard';

export interface CoachDiagnosticModalProps {
  open: boolean;
  todayKey: string;
  journal: CoachJournalRecord | null;
  onSubmitDiagnostics: (
    diagnostics: CoachDiagnosticActual[],
    stuckPoint?: string,
    journalDate?: string,
    messageId?: string
  ) => Promise<void>;
  onAddToMistakeReview?: (payload: {
    topic: string;
    question: string;
    wrongAttempt?: string;
    correctIdea: string;
    subject: 'calculus' | 'linalg';
  }) => Promise<{ code: string; dueDate: string } | null>;
  onClose: () => void;
}

export const CoachDiagnosticModal: React.FC<CoachDiagnosticModalProps> = ({
  open,
  todayKey,
  journal,
  onSubmitDiagnostics,
  onAddToMistakeReview,
  onClose
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const prompt = journal?.diagnosticPrompt;
  const diagInit = prompt
    ? resolveDiagnosticCardInitialState({
        messageId: prompt.messageId,
        firstDiagnosticMessageIdOfDate: prompt.messageId,
        actual: journal?.actual
      })
    : {};

  return (
    <div
      className="sc-modal-backdrop fixed inset-0 z-[70] flex items-center justify-center bg-ink/45 p-3 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="今日闭卷诊断"
      onClick={onClose}
    >
      <div
        data-coach-diagnostic-modal="true"
        className="sc-modal-panel flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-ink/10 bg-canvas text-ink shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-ink/10 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <ClipboardCheck className="h-4 w-4 shrink-0 text-accent" />
            <div className="min-w-0">
              <h3 className="truncate text-sm font-semibold text-ink">
                今日闭卷诊断 · 10 分钟
              </h3>
              <p className="tabular-nums text-[11px] text-muted">
                目标日期 {todayKey} · 提交自动双向同步至教练轨
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="关闭诊断弹窗"
            onClick={onClose}
            className="sc-pressable inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-muted hover:bg-surface hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
          {!prompt ? (
            <p className="py-8 text-center text-xs text-muted">
              今日暂无已同步的闭卷诊断题，可在晚间汇报生成后自动同步至此处。
            </p>
          ) : (
            <CoachDiagnosticCard
              key={prompt.messageId}
              rawText={prompt.rawText}
              targetDate={todayKey}
              diagnosticOnly
              initialDiagnostics={diagInit.initialDiagnostics}
              initialStuckPoint={diagInit.initialStuckPoint}
              onSubmitDiagnostics={(diags, stuck) =>
                onSubmitDiagnostics(diags, stuck, todayKey, prompt.messageId)
              }
              onAddToMistakeReview={onAddToMistakeReview}
            />
          )}
        </div>
      </div>
    </div>
  );
};
