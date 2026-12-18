import React from 'react';
import {
  AlertCircle,
  BookmarkCheck,
  BookmarkPlus,
  CheckCircle2,
  ClipboardCheck,
  Lightbulb,
  Loader2,
  RotateCcw,
  XCircle
} from 'lucide-react';
import { QUIZ_OPTION_KEYS, type QuizOptionKey } from '../../lib/prompts/quiz';
import { MathMarkdown } from '../common/MathMarkdown';
import type { StoredVariantQuizState } from './chatStorage';

export interface VariantQuizCardProps {
  quizState: StoredVariantQuizState;
  disabled?: boolean;
  onSelectOption: (option: QuizOptionKey) => void;
  onRetry: () => void;
  onManualCollect: () => void;
}

const VariantQuizCardInner: React.FC<VariantQuizCardProps> = ({
  quizState,
  disabled = false,
  onSelectOption,
  onRetry,
  onManualCollect
}) => {
  if (quizState.status === 'loading') {
    return (
      <section
        aria-label="变式单选题生成中"
        className="min-w-0 w-full rounded-2xl border border-indigo-200/80 bg-white p-4 shadow-sm"
      >
        <div className="flex items-center gap-2">
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
            <ClipboardCheck className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h3 className="text-xs font-semibold text-slate-900 sm:text-sm">
              变式单选题检测
            </h3>
            <p className="text-[11px] text-slate-500">
              独立命制同考点变式题，检验是否真正掌握方法
            </p>
          </div>
        </div>

        <div className="mt-3 flex items-center gap-2 rounded-xl border border-slate-200/70 bg-slate-50 px-3 py-3 text-xs text-slate-600">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-indigo-600" />
          <span>正在根据本题考点生成同类型变式单选题…</span>
        </div>
      </section>
    );
  }

  if (quizState.status === 'error' || !quizState.quiz) {
    return (
      <section
        role="alert"
        aria-label="变式单选题加载异常"
        className="min-w-0 w-full rounded-2xl border border-rose-200 bg-white p-4 shadow-sm"
      >
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-200/80 bg-rose-50/90 p-3 text-xs text-rose-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-rose-900">
              变式题格式异常，点击重试
            </p>
            {quizState.errorMessage && (
              <p className="mt-1 leading-relaxed break-words text-rose-700">
                {quizState.errorMessage}
              </p>
            )}
            <button
              type="button"
              disabled={disabled}
              onClick={onRetry}
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>点击重试</span>
            </button>
          </div>
        </div>
      </section>
    );
  }

  const { quiz, selectedOption, manualCollected, isDemo } = quizState;
  const isAnswered = Boolean(selectedOption);
  const isCorrect = isAnswered && selectedOption === quiz.correctOption;
  const isWrong = isAnswered && selectedOption !== quiz.correctOption;
  const isLocked = isAnswered || disabled;

  const handleOptionActivate = (key: QuizOptionKey) => {
    if (isLocked) return;
    onSelectOption(key);
  };

  return (
    <section
      aria-label="变式单选题交互卡片"
      className="min-w-0 w-full rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-sm sm:p-4"
    >
      {/* 顶部标题与考点标签 */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
            <ClipboardCheck className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-md bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-200/80">
                变式检测
              </span>
              {isDemo && (
                <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                  演示题
                </span>
              )}
              <h3 className="text-xs font-semibold text-slate-900 sm:text-sm">
                {quiz.topic}
              </h3>
            </div>
          </div>
        </div>

        {quiz.tags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            {quiz.tags.map((tag) => (
              <span
                key={tag}
                className="rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600"
              >
                {tag}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 题干区（支持行内公式与宽矩阵横向滚动） */}
      <div className="mt-3 min-w-0 max-w-full rounded-xl border border-slate-200/70 bg-slate-50/75 px-3 py-2.5">
        <MathMarkdown
          content={quiz.question}
          className="text-[14px] leading-7 text-slate-900 sm:text-[15px]"
        />
      </div>

      {/* A/B/C/D 选项列表（使用 role="button" 兼容块级公式滚动且立即锁定防连点） */}
      <div className="mt-3 space-y-2" role="group" aria-label="单选题选项">
        {QUIZ_OPTION_KEYS.map((key) => {
          const isChosen = selectedOption === key;
          const isRightOption = key === quiz.correctOption;

          let cardClass =
            'border-slate-200/90 bg-white hover:border-indigo-300 hover:bg-indigo-50/35 cursor-pointer';
          let badgeClass = 'bg-slate-100 text-slate-700';

          if (isAnswered) {
            if (isRightOption) {
              cardClass =
                'border-emerald-400 bg-emerald-50/85 ring-1 ring-emerald-200/80 cursor-default';
              badgeClass = 'bg-emerald-600 text-white';
            } else if (isChosen) {
              cardClass =
                'border-rose-300 bg-rose-50/90 ring-1 ring-rose-200/80 cursor-default';
              badgeClass = 'bg-rose-600 text-white';
            } else {
              cardClass =
                'border-slate-200/70 bg-slate-50/50 opacity-75 cursor-default';
              badgeClass = 'bg-slate-200/80 text-slate-500';
            }
          } else if (disabled) {
            cardClass =
              'border-slate-200/80 bg-slate-50/60 opacity-70 cursor-not-allowed';
          }

          return (
            <div
              key={key}
              role="button"
              tabIndex={isLocked ? -1 : 0}
              aria-disabled={isLocked}
              aria-pressed={isChosen}
              onClick={() => handleOptionActivate(key)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  handleOptionActivate(key);
                }
              }}
              className={`flex min-w-0 max-w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 transition-all focus:outline-none focus:ring-2 focus:ring-indigo-600/20 ${cardClass}`}
            >
              <span
                className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${badgeClass}`}
              >
                {key}
              </span>

              <div className="min-w-0 flex-1">
                <MathMarkdown
                  content={quiz.options[key]}
                  className="text-[14px] leading-7 text-slate-800"
                />
              </div>

              {isAnswered && isRightOption && (
                <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-emerald-600" />
              )}
              {isAnswered && isChosen && !isRightOption && (
                <XCircle className="mt-1 h-4 w-4 shrink-0 text-rose-600" />
              )}
            </div>
          );
        })}
      </div>

      {!isAnswered && (
        <p className="mt-2.5 text-[11px] text-slate-500">
          点击任一选项立即本地判题；选定后将锁定作答，选错会自动收录至错题本并触发定向纠偏。
        </p>
      )}

      {/* 判题结果与逐项解析区 */}
      {isAnswered && (
        <div className="mt-3.5 space-y-2.5 border-t border-slate-200/80 pt-3">
          {isCorrect && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200/90 bg-emerald-50/90 px-3 py-2.5 text-xs text-emerald-900">
              <div className="flex items-center gap-1.5 font-semibold">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>回答正确 · 已掌握本考点</span>
              </div>
              <button
                type="button"
                disabled={Boolean(manualCollected)}
                onClick={onManualCollect}
                className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-xs font-semibold transition-colors ${
                  manualCollected
                    ? 'cursor-default border-emerald-200 bg-white/90 text-emerald-700'
                    : 'border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-50'
                }`}
              >
                {manualCollected ? (
                  <>
                    <BookmarkCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    <span>已收藏</span>
                  </>
                ) : (
                  <>
                    <BookmarkPlus className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                    <span>手动收藏这道好题</span>
                  </>
                )}
              </button>
            </div>
          )}

          {isWrong && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200/90 bg-rose-50/90 px-3 py-2.5 text-xs text-rose-900">
              <div className="flex items-center gap-1.5 font-semibold">
                <XCircle className="h-4 w-4 shrink-0 text-rose-600" />
                <span>
                  你选了 {selectedOption}，正确答案是 {quiz.correctOption}
                </span>
              </div>
              <span className="inline-flex items-center gap-1 rounded-lg border border-amber-200/90 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                已自动收录至错题本
              </span>
            </div>
          )}

          {/* 核心正确思路与易错提醒 */}
          <div
            className={`min-w-0 rounded-xl border px-3 py-2.5 ${
              isWrong
                ? 'border-amber-200/90 bg-amber-50/80 text-amber-950'
                : 'border-slate-200/80 bg-slate-50/80 text-slate-800'
            }`}
          >
            <div
              className={`mb-1 flex items-center gap-1.5 text-xs font-semibold ${
                isWrong ? 'text-amber-800' : 'text-slate-800'
              }`}
            >
              <Lightbulb
                className={`h-3.5 w-3.5 shrink-0 ${
                  isWrong ? 'text-amber-600' : 'text-indigo-600'
                }`}
              />
              <span>{isWrong ? '核心正确思路与易错提醒' : '核心思路总结'}</span>
            </div>
            <MathMarkdown
              content={quiz.correctIdea}
              className="text-[13.5px] leading-7 text-slate-800"
            />
          </div>

          {/* 逐项解析对照 */}
          <div className="min-w-0 space-y-1.5 rounded-xl border border-slate-200/80 bg-white p-3">
            <p className="text-xs font-semibold text-slate-700">逐项解析</p>
            <div className="space-y-1.5">
              {QUIZ_OPTION_KEYS.map((key) => {
                const isRightOption = key === quiz.correctOption;
                const isWrongChosen = isWrong && key === selectedOption;

                return (
                  <div
                    key={key}
                    className={`flex min-w-0 items-start gap-2 rounded-lg px-2 py-1.5 ${
                      isWrongChosen
                        ? 'bg-rose-50/80'
                        : isRightOption
                          ? 'bg-emerald-50/75'
                          : 'bg-slate-50/60'
                    }`}
                  >
                    <span
                      className={`mt-1 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[11px] font-bold ${
                        isWrongChosen
                          ? 'bg-rose-600 text-white'
                          : isRightOption
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {key}
                    </span>
                    <div className="min-w-0 flex-1">
                      <MathMarkdown
                        content={quiz.explanations[key]}
                        className="text-[13px] leading-7 text-slate-700"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

export const VariantQuizCard = React.memo(VariantQuizCardInner);
VariantQuizCard.displayName = 'VariantQuizCard';
