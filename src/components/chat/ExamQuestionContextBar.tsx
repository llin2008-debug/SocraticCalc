import React from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  ZoomIn
} from 'lucide-react';
import { useAssetObjectUrl } from '../../lib/db/assets';
import type { ExamSet, QuestionItem, QuestionStatus } from '../../types/examSet';
import { MathMarkdown } from '../common/MathMarkdown';

const STATUS_OPTIONS: ReadonlyArray<{
  id: QuestionStatus;
  label: string;
  activeClass: string;
}> = [
  {
    id: 'todo',
    label: '未做',
    activeClass: 'bg-ink text-canvas border-ink'
  },
  {
    id: 'stuck',
    label: '卡壳',
    activeClass: 'bg-amber-600 text-white border-amber-600'
  },
  {
    id: 'done',
    label: '已完成',
    activeClass: 'bg-emerald-600 text-white border-emerald-600'
  }
];

export interface ExamQuestionContextBarProps {
  examSet: ExamSet;
  questions: QuestionItem[];
  currentQuestion: QuestionItem;
  isSwitchingDisabled?: boolean;
  onSelectQuestion: (question: QuestionItem) => void;
  onUpdateStatus: (status: QuestionStatus) => void;
  onBackToExamSet: () => void;
}

/**
 * 合并进画布轻页眉的紧凑试卷导航条（无独立白条与重边框，适配 375px 窄屏）
 */
export const ExamQuestionContextBar: React.FC<ExamQuestionContextBarProps> = ({
  examSet,
  questions,
  currentQuestion,
  isSwitchingDisabled = false,
  onSelectQuestion,
  onUpdateStatus,
  onBackToExamSet
}) => {
  const currentIdx = questions.findIndex((q) => q.id === currentQuestion.id);
  const prevQuestion = currentIdx > 0 ? questions[currentIdx - 1] : null;
  const nextQuestion =
    currentIdx >= 0 && currentIdx < questions.length - 1
      ? questions[currentIdx + 1]
      : null;

  const displayOrder = currentIdx >= 0 ? currentIdx + 1 : currentQuestion.order;

  return (
    <div
      aria-label="当前试卷题目导航"
      className="flex min-w-0 flex-wrap items-center justify-between gap-1.5 border-t border-ink/10 pt-1.5"
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <button
          type="button"
          onClick={onBackToExamSet}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-ink/15 bg-surface/80 px-2 py-1 text-[11px] font-semibold text-ink transition-colors hover:bg-surface"
          title="返回当前试卷题目列表"
        >
          <ArrowLeft className="h-3 w-3" />
          <span>试卷</span>
        </button>

        <span className="min-w-0 truncate text-[11px] font-medium text-muted">
          {examSet.title} · 第 {displayOrder}/{Math.max(1, questions.length)} 题
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <div
          role="group"
          aria-label="当前题目状态"
          className="flex items-center gap-1"
        >
          {STATUS_OPTIONS.map((opt) => {
            const isActive = currentQuestion.status === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onUpdateStatus(opt.id)}
                className={`rounded-lg border px-1.5 py-0.5 text-[11px] font-semibold transition-colors ${
                  isActive
                    ? opt.activeClass
                    : 'border-ink/15 bg-surface/70 text-muted hover:bg-surface hover:text-ink'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={!prevQuestion || isSwitchingDisabled}
            onClick={() => prevQuestion && onSelectQuestion(prevQuestion)}
            aria-label="上一题"
            title="上一题"
            className="inline-flex h-6 items-center gap-0.5 rounded-lg border border-ink/15 bg-surface/70 px-1.5 text-[11px] font-medium text-ink transition-colors hover:bg-surface disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">上一题</span>
          </button>
          <button
            type="button"
            disabled={!nextQuestion || isSwitchingDisabled}
            onClick={() => nextQuestion && onSelectQuestion(nextQuestion)}
            aria-label="下一题"
            title="下一题"
            className="inline-flex h-6 items-center gap-0.5 rounded-lg border border-ink/15 bg-surface/70 px-1.5 text-[11px] font-medium text-ink transition-colors hover:bg-surface disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span className="hidden sm:inline">下一题</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};

export interface ExamQuestionStarterCardProps {
  examSet: ExamSet;
  question: QuestionItem;
  disabled?: boolean;
  onStartGuidance: () => void;
  onOpenLightbox: (src: string, assetId?: string) => void;
}

export const ExamQuestionStarterCard: React.FC<ExamQuestionStarterCardProps> = ({
  examSet,
  question,
  disabled = false,
  onStartGuidance,
  onOpenLightbox
}) => {
  const resolvedImageUrl = useAssetObjectUrl(question.assetId);

  return (
    <section className="flex min-w-0 flex-1 flex-col justify-center gap-3 py-2">
      <div className="rounded-2xl border border-ink/10 bg-surface/65 p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="rounded-lg bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">
              {examSet.course === 'calculus' ? '高等数学' : '线性代数'}
            </span>
            <h2 className="truncate text-sm font-bold text-ink sm:text-base">
              {question.label}
            </h2>
          </div>
          <span className="text-[11px] text-muted">{examSet.title}</span>
        </div>

        {/* 白底扫描题目原图：深色模式仅柔化外框，严禁使用反色滤镜 */}
        {resolvedImageUrl && (
          <button
            type="button"
            onClick={() => onOpenLightbox(resolvedImageUrl, question.assetId)}
            className="group relative mt-3 block w-full overflow-hidden rounded-xl border border-ink/15 bg-white/95 p-2 text-center shadow-sm dark:border-ink/20"
            title="点击放大查看题目原图"
          >
            <img
              src={resolvedImageUrl}
              alt={question.label}
              className="mx-auto max-h-[180px] max-w-full rounded-lg object-contain sm:max-h-[260px]"
            />
            <span className="absolute right-2.5 bottom-2.5 inline-flex items-center gap-1 rounded-lg bg-black/70 px-2 py-0.5 text-[10px] font-medium text-white">
              <ZoomIn className="h-3 w-3" />
              <span>查看大图</span>
            </span>
          </button>
        )}

        {question.extractedText?.trim() && (
          <div className="mt-3 rounded-xl border border-ink/10 bg-canvas/85 px-3 py-2">
            <MathMarkdown
              content={question.extractedText}
              className="text-sm leading-7 text-ink"
            />
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted">
            也可以直接在下方输入框写下你的第一步思路再发送。
          </p>
          <button
            type="button"
            disabled={disabled}
            onClick={onStartGuidance}
            className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
          >
            <Sparkles className="h-4 w-4" />
            <span>一键开始苏格拉底引导</span>
          </button>
        </div>
      </div>
    </section>
  );
};
