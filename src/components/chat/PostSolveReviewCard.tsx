import React, { useState } from 'react';
import {
  BookCheck,
  ChevronDown,
  ChevronUp,
  Download,
  Layers,
  Tag
} from 'lucide-react';
import type { PostSolveReviewSummary } from '../../lib/chat/reviewSummary';
import { MathMarkdown } from '../common/MathMarkdown';

export interface PostSolveReviewCardProps {
  summary: PostSolveReviewSummary;
  hasMessages: boolean;
  flashcardEnabled: boolean;
  onCreateFlashcard: () => void;
  onExportMarkdown: () => void;
}

export const PostSolveReviewCard: React.FC<PostSolveReviewCardProps> = ({
  summary,
  hasMessages,
  flashcardEnabled,
  onCreateFlashcard,
  onExportMarkdown
}) => {
  const [expanded, setExpanded] = useState(false);

  if (!summary.unlocked) {
    return null;
  }

  return (
    <section
      aria-label="解后复盘卡"
      data-testid="post-solve-review-card"
      className="min-w-0 w-full rounded-2xl border border-accent/30 bg-surface/80 p-3.5 shadow-sm sm:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-accent text-white shadow-sm">
            <BookCheck className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="text-xs font-bold text-ink sm:text-sm">
                解后复盘卡
              </h3>
              <span className="rounded-md bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                本地提炼 · 零额外请求
              </span>
            </div>
            <p className="truncate text-[11px] text-muted">
              {summary.isEmptyDialogueFallback
                ? '手动标为已完成 · 题干与考点已就绪'
                : '已提炼本题考点标签、核心切入点与引导步骤'}
            </p>
          </div>
          {expanded ? (
            <ChevronUp className="h-4 w-4 shrink-0 text-muted" />
          ) : (
            <ChevronDown className="h-4 w-4 shrink-0 text-muted" />
          )}
        </button>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {flashcardEnabled && (
            <button
              type="button"
              onClick={onCreateFlashcard}
              className="inline-flex items-center gap-1 rounded-xl bg-accent px-2.5 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover"
            >
              <Layers className="h-3.5 w-3.5" />
              <span>一键制成抽认卡</span>
            </button>
          )}
          {hasMessages && (
            <button
              type="button"
              onClick={onExportMarkdown}
              className="inline-flex items-center gap-1 rounded-xl border border-ink/15 bg-canvas px-2.5 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-surface"
            >
              <Download className="h-3.5 w-3.5 text-accent" />
              <span>导出 .md</span>
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="mt-3 space-y-2.5 border-t border-ink/10 pt-3">
          {summary.tags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {summary.tags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 rounded-lg border border-ink/10 bg-canvas px-2 py-0.5 text-[11px] font-medium text-ink/85"
                >
                  <Tag className="h-3 w-3 text-accent" />
                  <span>{tag}</span>
                </span>
              ))}
            </div>
          )}

          {summary.isEmptyDialogueFallback ? (
            <div className="rounded-xl border border-ink/10 bg-canvas/85 p-3">
              <p className="mb-1 text-[11px] font-semibold text-accent">
                题目摘要（{summary.problemTitle}）
              </p>
              <MathMarkdown
                content={summary.problemSnippet}
                className="text-xs leading-6 text-ink"
              />
              <p className="mt-2 text-[11px] text-muted">
                {summary.coreTakeaway}
              </p>
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-ink/10 bg-canvas/90 p-3">
                <p className="mb-1 text-[11px] font-semibold text-accent">
                  核心切入点总结
                </p>
                <MathMarkdown
                  content={summary.coreTakeaway}
                  className="text-xs leading-6 text-ink"
                />
              </div>

              {summary.keySteps.length > 0 && (
                <div className="rounded-xl border border-ink/10 bg-canvas/75 p-3">
                  <p className="mb-1.5 text-[11px] font-semibold text-muted">
                    关键引导步骤摘要
                  </p>
                  <ul className="space-y-1.5">
                    {summary.keySteps.map((step, idx) => (
                      <li
                        key={`${idx}-${step.slice(0, 12)}`}
                        className="flex items-start gap-2 text-xs text-ink/90"
                      >
                        <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[10px] font-bold text-accent">
                          {idx + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <MathMarkdown
                            content={step}
                            className="text-xs leading-6 text-ink/90"
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
};
