import React from 'react';
import {
  BookMarked,
  BookmarkCheck,
  BookmarkPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Copy,
  Lightbulb,
  Loader2,
  StepForward,
  ZoomIn
} from 'lucide-react';
import { stripReadyForQuizTag } from '../../lib/prompts/socratic';
import { useAssetObjectUrl } from '../../lib/db/assets';
import { MathMarkdown } from '../common/MathMarkdown';
import type { StoredChatMessage, StoredRagCitation } from './chatStorage';

export interface RagCitationsBarProps {
  msgId: string;
  ragCitations: StoredRagCitation[];
  isExpanded: boolean;
  onToggleExpand: (msgId: string) => void;
}

export const RagCitationsBar: React.FC<RagCitationsBarProps> = React.memo(
  ({ msgId, ragCitations, isExpanded, onToggleExpand }) => {
    if (ragCitations.length === 0) return null;

    return (
      <div className="w-full max-w-[95%] sm:max-w-[88%]">
        <button
          type="button"
          aria-expanded={isExpanded}
          onClick={() => onToggleExpand(msgId)}
          className="inline-flex max-w-full items-center gap-1.5 rounded-xl border border-indigo-200/80 bg-indigo-50/75 px-2.5 py-1 text-[11px] font-medium text-indigo-700 transition-colors hover:bg-indigo-100/75"
        >
          <BookMarked className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
          <span className="truncate">
            已关联本地真题（{ragCitations.length} 条）
          </span>
          <span className="shrink-0 rounded-md bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
            最高 {Math.round(ragCitations[0].score * 100)}%
          </span>
          {isExpanded ? (
            <ChevronUp className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
          )}
        </button>

        {isExpanded && (
          <div className="mt-1.5 space-y-2 rounded-xl border border-slate-200/80 bg-white p-2.5 text-xs shadow-sm">
            {ragCitations.map((citation) => (
              <div
                key={citation.chunkId}
                className="rounded-lg border border-slate-100 bg-slate-50/70 p-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="min-w-0 break-words font-semibold text-slate-800">
                    {citation.chunkTitle}
                  </span>
                  <span className="shrink-0 rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                    匹配度 {Math.round(citation.score * 100)}%
                  </span>
                </div>
                <p className="mt-0.5 truncate text-[10px] text-slate-500">
                  来源：{citation.docTitle}
                  {citation.year ? ` · ${citation.year}` : ''} · 词法{' '}
                  {citation.breakdown.lexicalScore.toFixed(2)} / 算子{' '}
                  {citation.breakdown.mathScore.toFixed(2)} / 标签{' '}
                  {citation.breakdown.tagScore.toFixed(2)}
                </p>
                {(citation.matchedOperators.length > 0 ||
                  citation.matchedTags.length > 0) && (
                  <div className="mt-1.5 flex flex-wrap gap-1 text-[10px]">
                    {citation.matchedOperators.slice(0, 4).map((op) => (
                      <span
                        key={op}
                        className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-emerald-800"
                      >
                        算子 {op}
                      </span>
                    ))}
                    {citation.matchedTags.slice(0, 4).map((tag) => (
                      <span
                        key={tag}
                        className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-800"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                )}
                {citation.hintSummary && (
                  <div className="mt-1.5 border-t border-slate-200/70 pt-1.5 text-[11px] text-slate-600">
                    <span className="font-semibold text-amber-800">
                      防剧透思路方向：
                    </span>
                    <MathMarkdown
                      content={citation.hintSummary}
                      className="mt-0.5 text-[12px] leading-6 text-slate-700"
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }
);

RagCitationsBar.displayName = 'RagCitationsBar';

export interface ChatMessageItemProps {
  msg: StoredChatMessage;
  isRagExpanded: boolean;
  isCopied: boolean;
  quizReady: boolean;
  isQuizGenerating: boolean;
  isQuizTriggerDisabled: boolean;
  onToggleRagExpand: (msgId: string) => void;
  onOpenLightbox: (src: string, assetId?: string) => void;
  onCopyMessage: (msg: StoredChatMessage) => void;
  onManualCollectMessage: (msg: StoredChatMessage) => void;
  onTriggerVariantQuiz: () => void;
}

export const ChatMessageItem: React.FC<ChatMessageItemProps> = React.memo(
  ({
    msg,
    isRagExpanded,
    isCopied,
    quizReady,
    isQuizGenerating,
    isQuizTriggerDisabled,
    onToggleRagExpand,
    onOpenLightbox,
    onCopyMessage,
    onManualCollectMessage,
    onTriggerVariantQuiz
  }) => {
    const resolvedImageUrl = useAssetObjectUrl(
      msg.role === 'user' ? msg.assetId : undefined,
      msg.role === 'user' ? msg.imageDataUrl : undefined
    );

    if (msg.role === 'user') {
      const actionLabel =
        msg.actionType === 'STRONG_HINT'
          ? '请求强提示'
          : msg.actionType === 'SHOW_STEP'
            ? '查看当前步解析'
            : null;

      const fallbackActionDesc =
        msg.actionType === 'STRONG_HINT'
          ? '这步有点卡住了，请给我当前步骤的方法名与起手提示。'
          : msg.actionType === 'SHOW_STEP'
            ? '请仅演示当前卡住的这一小步，下一步交给我自己来算。'
            : '';

      return (
        <div className="flex min-w-0 justify-end">
          <div className="min-w-0 max-w-[90%] rounded-2xl rounded-tr-md border border-indigo-200/80 bg-indigo-50/85 px-3.5 py-2.5 text-slate-900 shadow-sm sm:max-w-[82%]">
            {actionLabel && (
              <div className="mb-1.5 flex items-center gap-1.5">
                <span
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-semibold ${
                    msg.actionType === 'STRONG_HINT'
                      ? 'bg-amber-100/90 text-amber-800'
                      : 'bg-indigo-100 text-indigo-700'
                  }`}
                >
                  {msg.actionType === 'STRONG_HINT' ? (
                    <Lightbulb className="h-3 w-3" />
                  ) : (
                    <StepForward className="h-3 w-3" />
                  )}
                  {actionLabel}
                </span>
              </div>
            )}

            {resolvedImageUrl && (
              <button
                type="button"
                onClick={() => onOpenLightbox(resolvedImageUrl, msg.assetId)}
                className="group relative mb-2 block overflow-hidden rounded-xl border border-indigo-200/70 bg-white"
                title="点击查看大图"
              >
                <img
                  src={resolvedImageUrl}
                  alt="用户上传的题目截图"
                  className="max-h-48 max-w-full object-contain"
                />
                <span className="absolute right-1.5 bottom-1.5 inline-flex items-center gap-1 rounded-lg bg-slate-900/65 px-2 py-0.5 text-[10px] font-medium text-white opacity-90 transition-opacity group-hover:opacity-100">
                  <ZoomIn className="h-3 w-3" />
                  查看大图
                </span>
              </button>
            )}

            {!resolvedImageUrl && msg.imageEvicted && (
              <p className="mb-1.5 rounded-lg bg-white/70 px-2 py-1 text-[11px] text-slate-500">
                [历史题目截图已为节省存储空间自动清理]
              </p>
            )}

            {msg.text.trim() ? (
              <MathMarkdown
                content={msg.text}
                className="text-[14px] text-slate-900 sm:text-[15px]"
              />
            ) : resolvedImageUrl ? (
              <p className="text-xs text-slate-600">
                已发送题目图片，请按苏格拉底方式引导第一步思路。
              </p>
            ) : fallbackActionDesc ? (
              <p className="text-xs leading-relaxed text-slate-700 sm:text-sm">
                {fallbackActionDesc}
              </p>
            ) : null}
          </div>
        </div>
      );
    }

    // AI 助教气泡（渲染层双重剥离保护，确保界面绝不残留标记）
    const stripped = stripReadyForQuizTag(msg.text);
    const isCompleted = Boolean(msg.readyForQuiz || stripped.readyForQuiz);
    const ragCitations = msg.ragCitations ?? [];

    return (
      <div className="flex min-w-0 flex-col items-start gap-1.5">
        <RagCitationsBar
          msgId={msg.id}
          ragCitations={ragCitations}
          isExpanded={isRagExpanded}
          onToggleExpand={onToggleRagExpand}
        />

        <div className="min-w-0 w-full max-w-[95%] rounded-2xl rounded-tl-md border border-slate-200/80 bg-white px-3.5 py-3 shadow-sm sm:max-w-[88%] sm:px-4">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-indigo-600 text-[10px] font-bold text-white">
                SC
              </span>
              <span className="text-xs font-semibold text-slate-700">
                苏格拉底助教
              </span>
              {msg.isRemedial && (
                <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200/80">
                  定向纠偏
                </span>
              )}
              {msg.stopped && (
                <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                  已停止生成
                </span>
              )}
            </div>
            {msg.isDemo && (
              <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                演示剧本
              </span>
            )}
          </div>

          <MathMarkdown content={stripped.cleanContent} />

          {isCompleted && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200/90 bg-emerald-50/90 px-3 py-2 text-xs text-emerald-800">
              <div className="flex items-center gap-1.5 font-semibold">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>本题引导完成 · 核心思路已打通</span>
              </div>
              <button
                type="button"
                disabled={isQuizTriggerDisabled}
                onClick={onTriggerVariantQuiz}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-55"
              >
                {isQuizGenerating ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>生成变式题中…</span>
                  </>
                ) : quizReady ? (
                  <>
                    <ClipboardCheck className="h-3.5 w-3.5" />
                    <span>查看变式检测</span>
                  </>
                ) : (
                  <>
                    <ClipboardCheck className="h-3.5 w-3.5" />
                    <span>开始变式检测</span>
                  </>
                )}
              </button>
            </div>
          )}

          <div className="mt-2.5 flex items-center justify-end gap-1.5 border-t border-slate-100 pt-2">
            <button
              type="button"
              aria-label="复制含 LaTeX 的 Markdown 原文"
              onClick={() => onCopyMessage(msg)}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                isCopied
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
              }`}
            >
              {isCopied ? (
                <>
                  <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  <span>已复制</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 shrink-0" />
                  <span>复制</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={Boolean(msg.manualCollected)}
              onClick={() => onManualCollectMessage(msg)}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                msg.manualCollected
                  ? 'cursor-default bg-emerald-50 text-emerald-700'
                  : 'text-slate-500 hover:bg-indigo-50/70 hover:text-indigo-700'
              }`}
            >
              {msg.manualCollected ? (
                <>
                  <BookmarkCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  <span>已收藏</span>
                </>
              ) : (
                <>
                  <BookmarkPlus className="h-3.5 w-3.5 shrink-0" />
                  <span>收藏至错题本</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    );
  }
);

ChatMessageItem.displayName = 'ChatMessageItem';
