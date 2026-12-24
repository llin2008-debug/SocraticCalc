import React from 'react';
import {
  BookMarked,
  BookmarkCheck,
  BookmarkPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Copy,
  Layers,
  Lightbulb,
  Loader2,
  Pencil,
  RotateCcw,
  StepForward,
  ZoomIn
} from 'lucide-react';
import { stripReadyForQuizTag } from '../../lib/prompts/socratic';
import { useAssetObjectUrl } from '../../lib/db/assets';
import { RETIRED_BUILTIN_WIDGET_IDS } from '../../lib/plugins/pluginRepo';
import type { AgentToolTraceEntry, CanvasArtifactMeta } from '../../types/agent';
import type { WidgetPlugin } from '../../types/plugin';
import { MathMarkdown } from '../common/MathMarkdown';
import { CanvasInlineCard } from '../widgets/CanvasInlineCard';
import { SandboxedWidgetHost } from '../widgets/SandboxedWidgetHost';
import { AgentToolTraceCard } from './AgentToolTraceCard';
import type { StoredChatMessage, StoredRagCitation } from './chatStorage';

export interface MathVerificationBadgeMeta {
  verified: boolean;
  tooltip: string;
}

/**
 * 从持久化 toolTrace 中提取最后一次有效 verify_math_numerically 结果（多步以最后一次为准；语法报错 ok:false 不误标偏差）
 */
export function getMathVerificationBadgeMeta(
  toolTrace?: AgentToolTraceEntry[]
): MathVerificationBadgeMeta | null {
  if (!toolTrace || toolTrace.length === 0) return null;

  for (let i = toolTrace.length - 1; i >= 0; i -= 1) {
    const entry = toolTrace[i];
    if (entry.toolName !== 'verify_math_numerically') continue;
    if (entry.status === 'error' || entry.status === 'running') continue;

    const meta = entry.mathVerification;
    const flatVerified =
      typeof (entry as { verified?: unknown }).verified === 'boolean'
        ? (entry as { verified?: boolean }).verified
        : undefined;
    const verified = meta ? meta.verified : flatVerified;
    if (typeof verified !== 'boolean') continue;

    const mode = meta?.mode ?? 'numeric';
    const maxError = meta?.maxError;
    const tooltip =
      typeof maxError === 'number' && Number.isFinite(maxError)
        ? `${mode} · maxError ${maxError.toExponential(1)}`
        : entry.summary || mode;

    return { verified, tooltip };
  }

  return null;
}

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
          className="inline-flex max-w-full items-center gap-1.5 rounded-xl border border-accent/25 bg-accent-soft/75 px-2.5 py-1 text-[11px] font-medium text-accent transition-colors hover:bg-accent-soft"
        >
          <BookMarked className="h-3.5 w-3.5 shrink-0 text-accent" />
          <span className="truncate">
            已关联本地真题（{ragCitations.length} 条）
          </span>
          <span className="shrink-0 rounded-md bg-canvas/90 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
            最高 {Math.round(ragCitations[0].score * 100)}%
          </span>
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 text-accent transition-transform duration-200 ${
              isExpanded ? 'rotate-180' : 'rotate-0'
            }`}
          />
        </button>

        <div
          className="sc-collapse"
          data-open={isExpanded ? 'true' : 'false'}
          aria-hidden={!isExpanded}
        >
          <div className="sc-collapse-inner">
            <div className="mt-1.5 space-y-2 rounded-xl border border-ink/10 bg-surface/70 p-2.5 text-xs shadow-sm">
              {ragCitations.map((citation) => (
                <div
                  key={citation.chunkId}
                  className="rounded-lg border border-ink/10 bg-canvas/75 p-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="min-w-0 break-words font-semibold text-ink">
                      {citation.chunkTitle}
                    </span>
                    <span className="shrink-0 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                      匹配度 {Math.round(citation.score * 100)}%
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[10px] text-muted">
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
                          className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-emerald-800 dark:text-emerald-300"
                        >
                          算子 {op}
                        </span>
                      ))}
                      {citation.matchedTags.slice(0, 4).map((tag) => (
                        <span
                          key={tag}
                          className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-800 dark:text-amber-300"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}
                  {citation.hintSummary && (
                    <div className="mt-1.5 border-t border-ink/10 pt-1.5 text-[11px] text-ink/80">
                      <span className="font-semibold text-amber-800 dark:text-amber-300">
                        防剧透思路方向：
                      </span>
                      <MathMarkdown
                        content={citation.hintSummary}
                        className="mt-0.5 text-[12px] leading-6 text-ink/85"
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }
);

RagCitationsBar.displayName = 'RagCitationsBar';

export interface ChatMessageItemProps {
  msg: StoredChatMessage;
  isRagExpanded: boolean;
  isCopied: boolean;
  isLastAssistantMessage?: boolean;
  isRegenerateDisabled?: boolean;
  isEditDisabled?: boolean;
  isEditing?: boolean;
  editingDraft?: string;
  quizReady: boolean;
  isQuizGenerating: boolean;
  isQuizTriggerDisabled: boolean;
  flashcardEnabled?: boolean;
  demoMode?: boolean;
  enabledWidgets?: WidgetPlugin[];
  activeCanvasArtifactId?: string | null;
  activeCanvasKey?: string | null;
  onInsertLatexFromWidget?: (latex: string) => void;
  onSendPromptFromWidget?: (prompt: string) => void;
  onOpenCanvas?: (artifact: CanvasArtifactMeta) => void;
  onOpenCanvasFullscreen?: (artifact: CanvasArtifactMeta) => void;
  onToggleRagExpand: (msgId: string) => void;
  onOpenLightbox: (src: string, assetId?: string) => void;
  onCopyMessage: (msg: StoredChatMessage) => void;
  onManualCollectMessage: (msg: StoredChatMessage) => void;
  onCreateFlashcard?: (msg: StoredChatMessage) => void;
  onRegenerateAssistantMessage?: (msg: StoredChatMessage) => void;
  onStartEditUserMessage?: (msg: StoredChatMessage) => void;
  onChangeEditingDraft?: (value: string) => void;
  onCancelEditUserMessage?: () => void;
  onConfirmEditUserMessage?: (msg: StoredChatMessage) => void;
  onTriggerVariantQuiz: () => void;
  onNavigateTab?: (tab: 'rag' | 'flashcards' | 'memory' | 'notebook') => void;
  onUndoToolAction?: (msgId: string, entry: AgentToolTraceEntry) => void;
  onConfirmPluginInstall?: (msgId: string, entry: AgentToolTraceEntry) => void;
  onDismissPluginInstall?: (msgId: string, entry: AgentToolTraceEntry) => void;
}

export const ChatMessageItem: React.FC<ChatMessageItemProps> = React.memo(
  ({
    msg,
    isRagExpanded,
    isCopied,
    isLastAssistantMessage = false,
    isRegenerateDisabled = false,
    isEditDisabled = false,
    isEditing = false,
    editingDraft = '',
    quizReady,
    isQuizGenerating,
    isQuizTriggerDisabled,
    flashcardEnabled = false,
    demoMode = false,
    enabledWidgets = [],
    activeCanvasArtifactId = null,
    activeCanvasKey = null,
    onInsertLatexFromWidget,
    onSendPromptFromWidget,
    onOpenCanvas,
    onOpenCanvasFullscreen,
    onToggleRagExpand,
    onOpenLightbox,
    onCopyMessage,
    onManualCollectMessage,
    onCreateFlashcard,
    onRegenerateAssistantMessage,
    onStartEditUserMessage,
    onChangeEditingDraft,
    onCancelEditUserMessage,
    onConfirmEditUserMessage,
    onTriggerVariantQuiz,
    onNavigateTab,
    onUndoToolAction,
    onConfirmPluginInstall,
    onDismissPluginInstall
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

      const canSubmitEdit =
        Boolean(editingDraft.trim()) || Boolean(resolvedImageUrl || msg.assetId || msg.imageDataUrl);

      return (
        <div className="flex min-w-0 flex-col items-end gap-1">
          <div className="min-w-0 max-w-[90%] rounded-2xl rounded-tr-md border border-accent/25 bg-accent-soft/80 px-3.5 py-2.5 text-ink shadow-sm sm:max-w-[82%]">
            {actionLabel && (
              <div className="mb-1.5 flex items-center gap-1.5">
                <span
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-semibold ${
                    msg.actionType === 'STRONG_HINT'
                      ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                      : 'bg-accent/15 text-accent'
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
                className="group relative mb-2 block overflow-hidden rounded-xl border border-ink/15 bg-white"
                title="点击查看大图"
              >
                <img
                  src={resolvedImageUrl}
                  alt="用户上传的题目截图"
                  className="max-h-48 max-w-full object-contain"
                />
                <span className="absolute right-1.5 bottom-1.5 inline-flex items-center gap-1 rounded-lg bg-black/70 px-2 py-0.5 text-[10px] font-medium text-white opacity-90 transition-opacity group-hover:opacity-100">
                  <ZoomIn className="h-3 w-3" />
                  查看大图
                </span>
              </button>
            )}

            {!resolvedImageUrl && msg.imageEvicted && (
              <p className="mb-1.5 rounded-lg bg-canvas/70 px-2 py-1 text-[11px] text-muted">
                [历史题目截图已为节省存储空间自动清理]
              </p>
            )}

            {isEditing ? (
              <div className="min-w-[220px] space-y-2 sm:min-w-[320px]">
                <textarea
                  value={editingDraft}
                  onChange={(e) => onChangeEditingDraft?.(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      e.stopPropagation();
                      onCancelEditUserMessage?.();
                      return;
                    }
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && canSubmitEdit) {
                      e.preventDefault();
                      onConfirmEditUserMessage?.(msg);
                    }
                  }}
                  rows={3}
                  autoFocus
                  data-edit-message-textarea="true"
                  aria-label="编辑用户消息"
                  placeholder="修改提问内容后保存并重发（将截断后续旧轮次）"
                  className="w-full resize-y rounded-xl border border-accent/40 bg-canvas px-2.5 py-2 text-xs leading-6 text-ink placeholder:text-muted/70 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 sm:text-sm"
                />
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => onCancelEditUserMessage?.()}
                    className="rounded-lg border border-ink/15 bg-canvas px-2.5 py-1 text-[11px] font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    data-edit-message-confirm="true"
                    disabled={!canSubmitEdit}
                    onClick={() => onConfirmEditUserMessage?.(msg)}
                    className="rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    保存并重发
                  </button>
                </div>
              </div>
            ) : msg.text.trim() ? (
              <MathMarkdown
                content={msg.text}
                className="text-ink"
              />
            ) : resolvedImageUrl ? (
              <p className="text-xs text-ink/80">
                已发送题目图片，请按苏格拉底方式引导第一步思路。
              </p>
            ) : fallbackActionDesc ? (
              <p className="text-xs leading-relaxed text-ink/85 sm:text-sm">
                {fallbackActionDesc}
              </p>
            ) : null}
          </div>

          {!isEditing && onStartEditUserMessage && (
            <div className="flex items-center justify-end pr-0.5">
              <button
                type="button"
                data-edit-message-btn="true"
                disabled={isEditDisabled}
                aria-label="编辑并重发该消息"
                title="编辑此消息并重新生成后续回复"
                onClick={() => onStartEditUserMessage(msg)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium text-muted transition-colors hover:bg-ink/5 hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Pencil className="h-3 w-3 shrink-0" />
                <span>编辑</span>
              </button>
            </div>
          )}
        </div>
      );
    }

    // AI 助教气泡（渲染层双重剥离保护，确保界面绝不残留标记）
    const stripped = stripReadyForQuizTag(msg.text);
    const isCompleted = Boolean(msg.readyForQuiz || stripped.readyForQuiz);
    const ragCitations = msg.ragCitations ?? [];
    const toolTrace = msg.toolTrace ?? [];
    const widgetRenders = toolTrace.filter(
      (entry) => Boolean(entry.widgetRender)
    );
    const canvasArtifacts = toolTrace.filter(
      (entry) => Boolean(entry.canvasArtifact)
    );
    const verifyBadge = getMathVerificationBadgeMeta(toolTrace);

    return (
      <div className="flex min-w-0 flex-col items-start gap-1.5">
        {toolTrace.length > 0 && (
          <AgentToolTraceCard
            msgId={msg.id}
            toolTrace={toolTrace}
            onNavigateTab={onNavigateTab}
            onUndoToolAction={onUndoToolAction}
            onConfirmPluginInstall={onConfirmPluginInstall}
            onDismissPluginInstall={onDismissPluginInstall}
          />
        )}
        {/* 内嵌沙箱交互组件独立于工具日志折叠态之外，常驻展示于 AI 气泡上方 */}
        {widgetRenders.map((entry) => {
          const meta = entry.widgetRender!;
          if (RETIRED_BUILTIN_WIDGET_IDS.has(meta.widgetId)) {
            return (
              <div
                key={meta.instanceKey}
                data-widget-retired={meta.widgetId}
                className="w-full max-w-[95%] rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 sm:max-w-[88%]"
              >
                该内置组件（<code className="rounded bg-canvas px-1 font-mono text-[11px]">{meta.widgetId}</code>）已下线，历史记录已保留。
              </div>
            );
          }
          const widgetDef = enabledWidgets.find((w) => w.id === meta.widgetId);
          if (!widgetDef) {
            return (
              <div
                key={meta.instanceKey}
                data-widget-missing={meta.widgetId}
                className="w-full max-w-[95%] rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 sm:max-w-[88%]"
              >
                交互组件 <code className="rounded bg-canvas px-1 font-mono text-[11px]">{meta.widgetId}</code> 已停用或被删除，可在创造工坊重新启用。
              </div>
            );
          }
          return (
            <div
              key={meta.instanceKey}
              className="w-full max-w-[95%] sm:max-w-[88%]"
            >
              <SandboxedWidgetHost
                widget={widgetDef}
                instanceKey={meta.instanceKey}
                title={meta.title}
                props={meta.props}
                mode="chat"
                onInsertLatex={onInsertLatexFromWidget}
                onSendPrompt={onSendPromptFromWidget}
              />
            </div>
          );
        })}

        {/* 对话内 Canvas 紧凑实时预览卡片（右侧分屏打开同一 Canvas 时自动暂停内嵌预览） */}
        {canvasArtifacts.map((entry) => {
          const artifact = entry.canvasArtifact!;
          const isSplitOpenForThis = Boolean(
            activeCanvasArtifactId &&
              activeCanvasArtifactId === artifact.artifactId &&
              (!activeCanvasKey || activeCanvasKey === artifact.instanceKey)
          );
          return (
            <CanvasInlineCard
              key={artifact.instanceKey}
              artifact={artifact}
              demoMode={demoMode}
              isSplitOpenForThis={isSplitOpenForThis}
              onOpenCanvas={onOpenCanvas}
              onOpenCanvasFullscreen={onOpenCanvasFullscreen}
              onInsertLatex={onInsertLatexFromWidget}
              onSendPrompt={onSendPromptFromWidget}
            />
          );
        })}
        <RagCitationsBar
          msgId={msg.id}
          ragCitations={ragCitations}
          isExpanded={isRagExpanded}
          onToggleExpand={onToggleRagExpand}
        />

        <div className="min-w-0 w-full max-w-[95%] rounded-2xl rounded-tl-md border border-ink/10 bg-surface/55 px-3.5 py-3 shadow-sm sm:max-w-[88%] sm:px-4">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-accent text-[10px] font-bold text-white">
                SC
              </span>
              <span className="text-xs font-semibold text-ink/85">
                苏格拉底助教
              </span>
              {msg.isRemedial && (
                <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-500/25 dark:text-amber-300">
                  定向纠偏
                </span>
              )}
              {verifyBadge && (
                <span
                  data-math-verify-badge={verifyBadge.verified ? 'verified' : 'mismatch'}
                  title={verifyBadge.tooltip}
                  className={
                    verifyBadge.verified
                      ? 'rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-500/25 dark:text-emerald-300'
                      : 'rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-500/25 dark:text-amber-300'
                  }
                >
                  {verifyBadge.verified ? '数值抽点验算通过' : '数值验算发现偏差'}
                </span>
              )}
              {msg.stopped && (
                <span className="rounded-md bg-ink/10 px-1.5 py-0.5 text-[10px] font-medium text-muted">
                  已停止生成
                </span>
              )}
            </div>
            {msg.isDemo && (
              <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                演示剧本
              </span>
            )}
          </div>

          <MathMarkdown content={stripped.cleanContent} />

          {isCompleted && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
              <div className="flex items-center gap-1.5 font-semibold">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>本题引导完成 · 核心思路已打通</span>
              </div>
              <button
                type="button"
                disabled={isQuizTriggerDisabled}
                onClick={onTriggerVariantQuiz}
                className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-55"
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

          <div className="mt-2.5 flex flex-wrap items-center justify-end gap-1.5 border-t border-ink/10 pt-2">
            {isLastAssistantMessage && onRegenerateAssistantMessage && (
              <button
                type="button"
                data-regenerate-message-btn="true"
                disabled={isRegenerateDisabled}
                aria-label="重新生成回复"
                title="按当前模型设置与导师策略重新生成此回复"
                onClick={() => onRegenerateAssistantMessage(msg)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-muted transition-colors hover:bg-accent-soft/70 hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                <span>重新生成</span>
              </button>
            )}

            <button
              type="button"
              aria-label="复制含 LaTeX 的 Markdown 原文"
              onClick={() => onCopyMessage(msg)}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                isCopied
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'text-muted hover:bg-ink/5 hover:text-ink'
              }`}
            >
              {isCopied ? (
                <>
                  <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>已复制</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 shrink-0" />
                  <span>复制</span>
                </>
              )}
            </button>

            {flashcardEnabled && onCreateFlashcard && (
              <button
                type="button"
                onClick={() => onCreateFlashcard(msg)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-muted transition-colors hover:bg-accent-soft/70 hover:text-accent"
              >
                <Layers className="h-3.5 w-3.5 shrink-0" />
                <span>制卡</span>
              </button>
            )}

            <button
              type="button"
              disabled={Boolean(msg.manualCollected)}
              onClick={() => onManualCollectMessage(msg)}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                msg.manualCollected
                  ? 'cursor-default bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'text-muted hover:bg-accent-soft/70 hover:text-accent'
              }`}
            >
              {msg.manualCollected ? (
                <>
                  <BookmarkCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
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
