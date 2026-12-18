import React, { useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Image as ImageIcon,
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
    activeClass: 'bg-slate-800 text-white border-slate-800'
  },
  {
    id: 'stuck',
    label: '卡壳',
    activeClass: 'bg-amber-500 text-white border-amber-500'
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
  onOpenLightbox: (src: string, assetId?: string) => void;
}

export const ExamQuestionContextBar: React.FC<ExamQuestionContextBarProps> = ({
  examSet,
  questions,
  currentQuestion,
  isSwitchingDisabled = false,
  onSelectQuestion,
  onUpdateStatus,
  onBackToExamSet,
  onOpenLightbox
}) => {
  // 移动端默认折叠题图预览，点击展开或弹出 Lightbox，不挤占对话空间
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const resolvedImageUrl = useAssetObjectUrl(currentQuestion.assetId);

  const currentIdx = questions.findIndex((q) => q.id === currentQuestion.id);
  const prevQuestion = currentIdx > 0 ? questions[currentIdx - 1] : null;
  const nextQuestion =
    currentIdx >= 0 && currentIdx < questions.length - 1
      ? questions[currentIdx + 1]
      : null;

  const displayOrder = currentIdx >= 0 ? currentIdx + 1 : currentQuestion.order;

  return (
    <section
      aria-label="当前试卷题目导航"
      className="sticky top-[90px] z-10 min-w-0 rounded-2xl border border-indigo-200/80 bg-white/95 px-3 py-2 shadow-sm backdrop-blur sm:top-[102px]"
    >
      {/* 第一行：卷名 + 进度 + 返回 + 上一题/下一题 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <button
            type="button"
            onClick={onBackToExamSet}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
            title="返回当前试卷题目列表"
          >
            <ArrowLeft className="h-3 w-3" />
            <span>返回试卷</span>
          </button>

          <span className="min-w-0 truncate text-xs font-semibold text-slate-900">
            {examSet.title} · 第 {displayOrder}/{Math.max(1, questions.length)} 题
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={!prevQuestion || isSwitchingDisabled}
            onClick={() => prevQuestion && onSelectQuestion(prevQuestion)}
            className="inline-flex items-center gap-0.5 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            <span>上一题</span>
          </button>
          <button
            type="button"
            disabled={!nextQuestion || isSwitchingDisabled}
            onClick={() => nextQuestion && onSelectQuestion(nextQuestion)}
            className="inline-flex items-center gap-0.5 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span>下一题</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 第二行：状态快捷切换 + 吸顶可折叠题图预览开关 */}
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-1.5">
        <div
          role="group"
          aria-label="当前题目状态"
          className="flex flex-wrap items-center gap-1"
        >
          <span className="mr-0.5 truncate text-[11px] font-medium text-slate-500">
            {currentQuestion.label}
          </span>
          {STATUS_OPTIONS.map((opt) => {
            const isActive = currentQuestion.status === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onUpdateStatus(opt.id)}
                className={`rounded-lg border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                  isActive
                    ? opt.activeClass
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          aria-expanded={previewExpanded}
          onClick={() => setPreviewExpanded((prev) => !prev)}
          className="inline-flex items-center gap-1 rounded-lg border border-indigo-200/80 bg-indigo-50/80 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 transition-colors hover:bg-indigo-100"
        >
          <ImageIcon className="h-3 w-3 shrink-0" />
          <span>{previewExpanded ? '收起题图' : '展开题图'}</span>
          {previewExpanded ? (
            <ChevronUp className="h-3 w-3 shrink-0" />
          ) : (
            <ChevronDown className="h-3 w-3 shrink-0" />
          )}
        </button>
      </div>

      {/* 展开后的题图缩略图与可选提取文本 */}
      {previewExpanded && (
        <div className="mt-2 flex flex-col gap-2 rounded-xl border border-slate-200/80 bg-slate-50/80 p-2 sm:flex-row sm:items-start">
          {resolvedImageUrl ? (
            <button
              type="button"
              onClick={() =>
                onOpenLightbox(resolvedImageUrl, currentQuestion.assetId)
              }
              className="group relative shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-white"
              title="点击放大查看原图"
            >
              <img
                src={resolvedImageUrl}
                alt={currentQuestion.label}
                className="max-h-36 w-full object-contain sm:max-w-[220px]"
              />
              <span className="absolute right-1.5 bottom-1.5 inline-flex items-center gap-0.5 rounded bg-slate-900/70 px-1.5 py-0.5 text-[10px] font-medium text-white">
                <ZoomIn className="h-3 w-3" />
                <span>放大</span>
              </span>
            </button>
          ) : (
            <div className="flex h-20 w-32 shrink-0 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white text-[11px] text-slate-400">
              题图加载中…
            </div>
          )}

          {currentQuestion.extractedText?.trim() && (
            <div className="min-w-0 flex-1 rounded-lg bg-white px-2.5 py-1.5">
              <MathMarkdown
                content={currentQuestion.extractedText}
                className="text-xs leading-6 text-slate-800"
              />
            </div>
          )}
        </div>
      )}
    </section>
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
      <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="rounded-lg bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
              {examSet.course === 'calculus' ? '高等数学' : '线性代数'}
            </span>
            <h2 className="truncate text-sm font-bold text-slate-900 sm:text-base">
              {question.label}
            </h2>
          </div>
          <span className="text-[11px] text-slate-500">{examSet.title}</span>
        </div>

        {resolvedImageUrl && (
          <button
            type="button"
            onClick={() => onOpenLightbox(resolvedImageUrl, question.assetId)}
            className="group relative mt-3 block w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-50/70 p-2 text-center"
            title="点击放大查看题目原图"
          >
            <img
              src={resolvedImageUrl}
              alt={question.label}
              className="mx-auto max-h-56 max-w-full rounded-lg object-contain"
            />
            <span className="absolute right-2.5 bottom-2.5 inline-flex items-center gap-1 rounded-lg bg-slate-900/70 px-2 py-0.5 text-[10px] font-medium text-white">
              <ZoomIn className="h-3 w-3" />
              <span>查看大图</span>
            </span>
          </button>
        )}

        {question.extractedText?.trim() && (
          <div className="mt-3 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2">
            <MathMarkdown
              content={question.extractedText}
              className="text-sm leading-7 text-slate-800"
            />
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-500">
            也可以直接在下方输入框写下你的第一步思路再发送。
          </p>
          <button
            type="button"
            disabled={disabled}
            onClick={onStartGuidance}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
          >
            <Sparkles className="h-4 w-4" />
            <span>一键开始苏格拉底引导</span>
          </button>
        </div>
      </div>
    </section>
  );
};
