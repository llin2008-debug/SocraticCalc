/**
 * PersonalAgent 气泡内「闭卷 10 分钟诊断卡」（v3-personal）
 * - 自动识别教练输出中的 `━━━ 对答案 ━━━` 分隔符，默认折叠锁定答案区
 * - 内置 10 分钟闭卷倒计时器 + 可选 AST 数值抽点验算（mathVerifier.ts）
 * - 交卷展开后强制勾选「闭卷独立 / 翻笔记 / 未做」并写回今日 CoachJournalActual（口述绝不计入独立）
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  Calculator,
  CheckCircle2,
  Clock,
  Eye,
  Lock,
  Play,
  Pause,
  RotateCcw
} from 'lucide-react';
import { verifyMathNumerically } from '../../lib/agent/mathVerifier';
import {
  COACH_ANSWER_SEPARATOR,
  parseCoachReportOutput
} from '../../lib/coach/boxScheduler';
import type {
  CoachAttemptMode,
  CoachDiagnosticActual
} from '../../types/coach';
import { MathMarkdown } from '../common/MathMarkdown';

export interface CoachDiagnosticCardProps {
  rawText: string;
  targetDate: string;
  /** 从对应日期的 CoachJournal 回显已写入的诊断成绩，切页不丢失 */
  initialDiagnostics?: CoachDiagnosticActual[];
  initialStuckPoint?: string;
  /** 浏览已归档只读周报时禁用写回 */
  readOnly?: boolean;
  onSubmitDiagnostics?: (
    diagnostics: CoachDiagnosticActual[],
    stuckPoint?: string
  ) => Promise<void> | void;
}

const TEN_MINUTES_SEC = 10 * 60;

function formatTimer(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const CoachDiagnosticCard: React.FC<CoachDiagnosticCardProps> = ({
  rawText,
  targetDate,
  initialDiagnostics,
  initialStuckPoint,
  readOnly = false,
  onSubmitDiagnostics
}) => {
  const parsed = useMemo(
    () => parseCoachReportOutput(rawText, targetDate),
    [rawText, targetDate]
  );

  const sepIdx = rawText.indexOf(COACH_ANSWER_SEPARATOR);
  const frontMarkdown =
    sepIdx >= 0 ? rawText.slice(0, sepIdx).trim() : rawText.trim();
  const answerMarkdown =
    sepIdx >= 0
      ? rawText.slice(sepIdx + COACH_ANSWER_SEPARATOR.length).trim()
      : '';

  const initQ1 = initialDiagnostics?.find((d) => d.index === 1);
  const initQ2 = initialDiagnostics?.find((d) => d.index === 2);
  const hasSavedInitial = Boolean(
    initialDiagnostics?.some((d) => d.score !== null || d.mode !== 'not_done')
  );

  const [secondsLeft, setSecondsLeft] = useState(TEN_MINUTES_SEC);
  const [running, setRunning] = useState(false);
  const [unlocked, setUnlocked] = useState(hasSavedInitial || readOnly);

  const [q1Score, setQ1Score] = useState<number>(initQ1?.score ?? 10);
  const [q1Mode, setQ1Mode] = useState<CoachAttemptMode | ''>(
    hasSavedInitial && initQ1 ? initQ1.mode : ''
  );
  const [q2Score, setQ2Score] = useState<number>(initQ2?.score ?? 10);
  const [q2Mode, setQ2Mode] = useState<CoachAttemptMode | ''>(
    hasSavedInitial && initQ2 ? initQ2.mode : ''
  );
  const [stuckNote, setStuckNote] = useState(initialStuckPoint ?? '');
  const [savedNotice, setSavedNotice] = useState(hasSavedInitial);

  // 当异步刷新或跨端同步回刷对应日期的诊断记录时，同步回显状态
  useEffect(() => {
    if (!initialDiagnostics) return;
    const saved = initialDiagnostics.some(
      (d) => d.score !== null || d.mode !== 'not_done'
    );
    if (!saved) return;
    const d1 = initialDiagnostics.find((d) => d.index === 1);
    const d2 = initialDiagnostics.find((d) => d.index === 2);
    setUnlocked(true);
    setSavedNotice(true);
    if (d1) {
      setQ1Mode(d1.mode);
      if (d1.score !== null) setQ1Score(d1.score);
    }
    if (d2) {
      setQ2Mode(d2.mode);
      if (d2.score !== null) setQ2Score(d2.score);
    }
    if (initialStuckPoint !== undefined) {
      setStuckNote(initialStuckPoint);
    }
  }, [initialDiagnostics, initialStuckPoint]);

  // 可选轻量数学抽点验算器（复用 mathVerifier.ts，无 eval）
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [verifyLhs, setVerifyLhs] = useState('');
  const [verifyRhs, setVerifyRhs] = useState('');
  const [verifyResult, setVerifyResult] = useState<string | null>(null);

  useEffect(() => {
    if (!running || unlocked) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setRunning(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [running, unlocked]);

  const canSubmit = Boolean(q1Mode && q2Mode);

  const handleSaveScores = async () => {
    if (!q1Mode || !q2Mode || !onSubmitDiagnostics) return;
    const payload: CoachDiagnosticActual[] = [
      {
        index: 1,
        score: q1Mode === 'not_done' ? null : q1Score,
        maxScore: 10,
        mode: q1Mode
      },
      {
        index: 2,
        score: q2Mode === 'not_done' ? null : q2Score,
        maxScore: 10,
        mode: q2Mode
      }
    ];
    await onSubmitDiagnostics(payload, stuckNote.trim() || undefined);
    setSavedNotice(true);
  };

  const handleRunVerify = () => {
    const lhs = verifyLhs.trim();
    const rhs = verifyRhs.trim();
    if (!lhs || !rhs) return;
    const res = verifyMathNumerically({
      mode: 'equivalence',
      exprA: lhs,
      exprB: rhs
    });
    setVerifyResult(
      res.ok && res.verified
        ? `✓ 数值抽点一致：${res.summary}`
        : `✕ 抽点不一致：${res.error || res.summary}`
    );
  };

  return (
    <div data-coach-diagnostic-card="true" className="space-y-3">
      {/* 1. 前半段：计划 / 砍 / 判据 / 诊断题面 / 归因 */}
      <div className="math-prose text-sm leading-7 text-ink">
        <MathMarkdown content={frontMarkdown} />
      </div>

      {parsed.violations.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
          骨架校验提醒：{parsed.violations.join('；')}
        </div>
      )}

      {/* 2. 闭卷 10 分钟答案锁定区 */}
      {answerMarkdown && (
        <div className="rounded-2xl border border-ink/12 bg-surface/65 p-3">
          {!unlocked ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-ink">
                <Lock className="h-3.5 w-3.5 text-accent" />
                <span className="font-semibold">闭卷 10 分钟 · 答案区已锁定</span>
                <span className="inline-flex items-center gap-1 rounded-full bg-canvas px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-accent ring-1 ring-ink/10">
                  <Clock className="h-3 w-3" />
                  {formatTimer(secondsLeft)}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setRunning((r) => !r)}
                  className="inline-flex items-center gap-1 rounded-xl border border-ink/15 bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-surface"
                >
                  {running ? (
                    <>
                      <Pause className="h-3 w-3" />
                      <span>暂停</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3 w-3 text-accent" />
                      <span>{secondsLeft < TEN_MINUTES_SEC ? '继续计时' : '开始计时'}</span>
                    </>
                  )}
                </button>

                {secondsLeft < TEN_MINUTES_SEC && (
                  <button
                    type="button"
                    aria-label="重置倒计时"
                    onClick={() => {
                      setRunning(false);
                      setSecondsLeft(TEN_MINUTES_SEC);
                    }}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-xl border border-ink/15 bg-canvas text-muted hover:text-ink"
                  >
                    <RotateCcw className="h-3 w-3" />
                  </button>
                )}

                <button
                  type="button"
                  data-coach-unlock-answer-btn="true"
                  onClick={() => {
                    setRunning(false);
                    setUnlocked(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-xl bg-accent px-3 py-1 text-[11px] font-semibold text-white shadow-xs hover:bg-accent-hover"
                >
                  <Eye className="h-3 w-3" />
                  <span>停笔对答案</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink/10 pb-2">
                <span className="text-xs font-semibold text-accent">
                  {COACH_ANSWER_SEPARATOR}
                </span>
                <button
                  type="button"
                  onClick={() => setVerifyOpen((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-ink/12 bg-canvas px-2 py-0.5 text-[11px] font-medium text-muted hover:text-ink"
                >
                  <Calculator className="h-3 w-3 text-accent" />
                  <span>{verifyOpen ? '收起抽点验算' : '数值抽点验算'}</span>
                </button>
              </div>

              <div className="math-prose text-sm leading-7 text-ink">
                <MathMarkdown content={answerMarkdown} />
              </div>

              {verifyOpen && (
                <div className="rounded-xl border border-ink/10 bg-canvas p-2.5 text-xs">
                  <p className="mb-1.5 text-[11px] font-medium text-muted">
                    等价表达式抽点核验（复用无 eval 数值验算器，例：`sin(x)^2+cos(x)^2` vs `1`）
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <input
                      type="text"
                      value={verifyLhs}
                      onChange={(e) => setVerifyLhs(e.target.value)}
                      placeholder="表达式 A（如 (x^2-1)/(x-1)）"
                      className="min-w-[120px] flex-1 rounded-lg border border-ink/15 bg-surface/60 px-2 py-1 font-mono text-[11px] text-ink focus:border-accent focus:outline-none"
                    />
                    <input
                      type="text"
                      value={verifyRhs}
                      onChange={(e) => setVerifyRhs(e.target.value)}
                      placeholder="候选结果 B（如 x+1）"
                      className="min-w-[120px] flex-1 rounded-lg border border-ink/15 bg-surface/60 px-2 py-1 font-mono text-[11px] text-ink focus:border-accent focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleRunVerify}
                      className="rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-accent-hover"
                    >
                      验算
                    </button>
                  </div>
                  {verifyResult && (
                    <p className="mt-1.5 font-mono text-[11px] text-ink">
                      {verifyResult}
                    </p>
                  )}
                </div>
              )}

              {/* 诚实打分与完成方式必选回写 */}
              {readOnly ? (
                <div className="rounded-xl border border-ink/10 bg-canvas px-3 py-2 text-[11px] text-muted">
                  已归档周报（只读）
                  {savedNotice && q1Mode && q2Mode
                    ? ` · 已记录：题1 ${q1Mode === 'not_done' ? '未做' : `${q1Score}/10`}，题2 ${
                        q2Mode === 'not_done' ? '未做' : `${q2Score}/10`
                      }`
                    : ''}
                </div>
              ) : onSubmitDiagnostics ? (
                <div className="space-y-2 rounded-xl border border-ink/10 bg-canvas p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] font-semibold text-ink">
                      诚实记分（必选作答方式；翻笔记按未独立计，不计入严格独立率）
                    </p>
                    {savedNotice && (
                      <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                        已同步写入实际
                      </span>
                    )}
                  </div>

                  {[
                    {
                      idx: 1,
                      score: q1Score,
                      setScore: setQ1Score,
                      mode: q1Mode,
                      setMode: setQ1Mode
                    },
                    {
                      idx: 2,
                      score: q2Score,
                      setScore: setQ2Score,
                      mode: q2Mode,
                      setMode: setQ2Mode
                    }
                  ].map((item) => (
                    <div
                      key={item.idx}
                      className="flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-medium text-ink">
                        诊断题 {item.idx}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(
                          [
                            ['independent', '闭卷独立'],
                            ['with_notes', '翻笔记'],
                            ['not_done', '未做']
                          ] as const
                        ).map(([modeVal, label]) => (
                          <button
                            key={modeVal}
                            type="button"
                            onClick={() => item.setMode(modeVal)}
                            className={`rounded-lg border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                              item.mode === modeVal
                                ? modeVal === 'independent'
                                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : 'border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                : 'border-ink/12 bg-surface/60 text-muted hover:text-ink'
                            }`}
                          >
                            {label}
                          </button>
                        ))}

                        {item.mode && item.mode !== 'not_done' && (
                          <label className="inline-flex items-center gap-1 text-[11px] text-muted">
                            <input
                              type="number"
                              min={0}
                              max={10}
                              value={item.score}
                              onChange={(e) =>
                                item.setScore(
                                  Math.max(
                                    0,
                                    Math.min(10, Number(e.target.value) || 0)
                                  )
                                )
                              }
                              className="w-12 rounded-lg border border-ink/15 bg-surface px-1.5 py-0.5 text-center font-mono text-xs text-ink"
                            />
                            <span>/10</span>
                          </label>
                        )}
                      </div>
                    </div>
                  ))}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={stuckNote}
                      onChange={(e) => setStuckNote(e.target.value)}
                      placeholder="一句话卡点（可选）"
                      className="min-w-[140px] flex-1 rounded-lg border border-ink/15 bg-surface/60 px-2.5 py-1 text-xs text-ink focus:border-accent focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={!canSubmit}
                      onClick={() => void handleSaveScores()}
                      className="inline-flex items-center gap-1 rounded-xl bg-accent px-3 py-1 text-xs font-semibold text-white shadow-xs hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>{savedNotice ? '更新今日实际' : '写入今日实际'}</span>
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
