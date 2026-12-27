/**
 * 8 分钟遮答案错题回炉浮层（v3-personal）
 * - 只露题干 + 8:00 单题计时器；展开思路后再诚实选择「闭卷独立通过 / 翻笔记 / 卡住顺延」
 * - 严格遵守 COACH.md：翻笔记或卡住绝不标排期完成，自动顺延到下一个未满每日上限的回炉日
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Eye,
  Pause,
  Play,
  RotateCcw,
  X
} from 'lucide-react';
import type { CoachAttemptMode, MistakeCoachMeta } from '../../types/coach';
import type { MistakeItem } from '../../types/mistake';
import { MathMarkdown } from '../common/MathMarkdown';

export interface CoachReviewItem {
  meta: MistakeCoachMeta;
  mistake?: MistakeItem;
}

export interface CoachReviewModalProps {
  open: boolean;
  items: CoachReviewItem[];
  onRecordOutcome: (
    meta: MistakeCoachMeta,
    mode: CoachAttemptMode,
    stuckNote?: string
  ) => Promise<void>;
  onClose: () => void;
}

const EIGHT_MINUTES_SEC = 8 * 60;

function formatTimer(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const CoachReviewModal: React.FC<CoachReviewModalProps> = ({
  open,
  items,
  onRecordOutcome,
  onClose
}) => {
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(EIGHT_MINUTES_SEC);
  const [running, setRunning] = useState(true);
  const [stuckNote, setStuckNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const deadlineAtRef = useRef<number | null>(null);
  const secondsLeftRef = useRef<number>(secondsLeft);
  secondsLeftRef.current = secondsLeft;

  useEffect(() => {
    if (!open) {
      deadlineAtRef.current = null;
      return;
    }
    setIndex(0);
    setRevealed(false);
    setSecondsLeft(EIGHT_MINUTES_SEC);
    deadlineAtRef.current = Date.now() + EIGHT_MINUTES_SEC * 1000;
    setRunning(true);
    setStuckNote('');
  }, [open]);

  // 绝对时间戳差值防漂移计时（手机锁屏/切后台回来仍准确扣减）
  useEffect(() => {
    if (!open || !running || revealed) {
      deadlineAtRef.current = null;
      return;
    }
    if (deadlineAtRef.current === null) {
      deadlineAtRef.current = Date.now() + secondsLeftRef.current * 1000;
    }
    const syncRemaining = () => {
      if (deadlineAtRef.current === null) return;
      const remaining = Math.max(
        0,
        Math.ceil((deadlineAtRef.current - Date.now()) / 1000)
      );
      setSecondsLeft(remaining);
      if (remaining <= 0) {
        deadlineAtRef.current = null;
        setRunning(false);
      }
    };
    const id = window.setInterval(syncRemaining, 500);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        syncRemaining();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [open, running, revealed]);

  if (!open) return null;

  const current = items[index];

  const handleChoose = async (mode: CoachAttemptMode) => {
    if (!current || submitting) return;
    setSubmitting(true);
    try {
      await onRecordOutcome(current.meta, mode, stuckNote.trim() || undefined);
      setStuckNote('');
      setRevealed(false);
      setSecondsLeft(EIGHT_MINUTES_SEC);
      deadlineAtRef.current = Date.now() + EIGHT_MINUTES_SEC * 1000;
      setRunning(true);
      if (index + 1 < items.length) {
        setIndex((i) => i + 1);
      } else {
        onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-ink/45 p-3 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="闭卷错题回炉"
    >
      <div className="sc-modal-panel flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-ink/10 bg-canvas text-ink shadow-2xl">
        <div className="flex items-center justify-between gap-2 border-b border-ink/10 px-4 py-3">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-ink">
              闭卷错题回炉 · 每题限 8 分钟
            </h3>
            <p className="text-[11px] text-muted">
              {current
                ? `第 ${index + 1} / ${items.length} 条 · ${current.meta.code} · ${current.meta.errType}`
                : '当前无到期回炉错题'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {current && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums ${
                  secondsLeft === 0
                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                    : 'bg-surface text-accent'
                }`}
              >
                <Clock className="h-3.5 w-3.5" />
                {formatTimer(secondsLeft)}
              </span>
            )}
            <button
              type="button"
              aria-label="关闭回炉浮层"
              onClick={onClose}
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-muted hover:bg-surface hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 space-y-4">
          {!current ? (
            <p className="py-8 text-center text-xs text-muted">
              今日到期回炉错题已全部清零。
            </p>
          ) : (
            <>
              <div className="rounded-2xl border border-ink/10 bg-surface/55 p-4">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
                  <span className="font-semibold text-ink">
                    {current.meta.code} · {current.meta.title}
                  </span>
                  <span>
                    已闭卷实证 {current.meta.independentPasses} 次
                  </span>
                </div>
                <div className="math-prose text-sm leading-7 text-ink">
                  <MathMarkdown
                    content={
                      current.mistake?.question ||
                      `（请在草稿纸闭卷重做：${current.meta.title}）`
                    }
                  />
                </div>
              </div>

              {!revealed ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-dashed border-ink/15 bg-surface/35 px-4 py-3">
                  <span className="text-xs text-muted">
                    {secondsLeft === 0
                      ? '8 分钟已到，先停笔展开核对并记下卡在哪一步。'
                      : '答案与起手信号已遮盖，请先在纸上闭卷独立作答。'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setRunning((r) => !r)}
                      className="inline-flex items-center gap-1 rounded-xl border border-ink/15 bg-canvas px-2.5 py-1 text-xs font-medium text-ink"
                    >
                      {running ? (
                        <>
                          <Pause className="h-3.5 w-3.5" />
                          <span>暂停</span>
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5 text-accent" />
                          <span>继续</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        deadlineAtRef.current =
                          Date.now() + EIGHT_MINUTES_SEC * 1000;
                        setSecondsLeft(EIGHT_MINUTES_SEC);
                        setRunning(true);
                      }}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-xl border border-ink/15 bg-canvas text-muted hover:text-ink"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      data-coach-reveal-review-btn="true"
                      onClick={() => {
                        setRunning(false);
                        setRevealed(true);
                      }}
                      className="inline-flex items-center gap-1 rounded-xl bg-accent px-3 py-1 text-xs font-semibold text-white hover:bg-accent-hover"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>展开答案核对</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3 rounded-2xl border border-ink/12 bg-surface/45 p-4">
                  {current.meta.triggerSignal && (
                    <div>
                      <p className="text-[11px] font-semibold text-accent">
                        起手信号
                      </p>
                      <div className="math-prose mt-1 text-sm leading-7 text-ink">
                        <MathMarkdown content={current.meta.triggerSignal} />
                      </div>
                    </div>
                  )}
                  <div>
                    <p className="text-[11px] font-semibold text-ink">
                      正解与更快路线
                    </p>
                    <div className="math-prose mt-1 text-sm leading-7 text-ink">
                      <MathMarkdown
                        content={
                          current.meta.fastRoute ||
                          current.mistake?.correctIdea ||
                          '暂无录入解答'
                        }
                      />
                    </div>
                  </div>

                  <div className="space-y-2 border-t border-ink/10 pt-3">
                    <input
                      type="text"
                      value={stuckNote}
                      onChange={(e) => setStuckNote(e.target.value)}
                      placeholder="如未独立做出，写一行「忘了哪个公式/哪一步」（可选）"
                      className="w-full rounded-xl border border-ink/15 bg-canvas px-3 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                    />
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleChoose('independent')}
                        className="inline-flex items-center justify-center gap-1 rounded-xl bg-emerald-600 px-2.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>闭卷独立通过</span>
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleChoose('with_notes')}
                        className="rounded-xl border border-amber-500/40 bg-amber-500/12 px-2.5 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-500/20 dark:text-amber-300 disabled:opacity-50"
                      >
                        翻笔记（顺延）
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleChoose('not_done')}
                        className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-2.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-500/20 dark:text-rose-300 disabled:opacity-50"
                      >
                        卡住（顺延）
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
