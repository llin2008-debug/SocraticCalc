import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookMarked,
  BookmarkCheck,
  BookmarkPlus,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Copy,
  Layers,
  Lightbulb,
  ListTodo,
  Loader2,
  Pencil,
  Play,
  RotateCcw,
  StepForward,
  Unlock,
  ZoomIn
} from 'lucide-react';
import { stripReadyForQuizTag } from '../../lib/prompts/socratic';
import { useAssetObjectUrl } from '../../lib/db/assets';
import { RETIRED_BUILTIN_WIDGET_IDS } from '../../lib/plugins/pluginRepo';
import { focusElementIfDesktop } from '../../lib/ui/mobileFocusGuard';
import type {
  AgentToolTraceEntry,
  CanvasArtifactMeta,
  MathVerifySamplePointMeta
} from '../../types/agent';
import type { WidgetPlugin } from '../../types/plugin';
import { MathMarkdown } from '../common/MathMarkdown';
import { CanvasInlineCard } from '../widgets/CanvasInlineCard';
import { SandboxedWidgetHost } from '../widgets/SandboxedWidgetHost';
import { AgentToolTraceCard } from './AgentToolTraceCard';
import type { StoredChatMessage, StoredRagCitation } from './chatStorage';

export interface MathVerificationBadgeMeta {
  verified: boolean;
  tooltip: string;
  mode: string;
  validPoints?: number;
  maxError?: number;
  computedValue?: number;
  expectedValue?: number;
  summary?: string;
  samples?: MathVerifySamplePointMeta[];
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

    return {
      verified,
      tooltip,
      mode,
      validPoints: meta?.validPoints,
      maxError: meta?.maxError,
      computedValue: meta?.computedValue,
      expectedValue: meta?.expectedValue,
      summary: meta?.summary || entry.summary,
      samples: meta?.samples
    };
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
      <div className="w-full max-w-full">
        <button
          type="button"
          aria-expanded={isExpanded}
          onClick={() => onToggleExpand(msgId)}
          className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-surface/85 px-2.5 py-1 text-[11px] font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
        >
          <BookMarked className="h-3.5 w-3.5 shrink-0 text-accent" />
          <span className="truncate">
            关联真题 {ragCitations.length} 条
          </span>
          <span className="tabular-nums shrink-0 text-[10px] font-medium text-[var(--success)]">
            最高 {Math.round(ragCitations[0].score * 100)}%
          </span>
          <ChevronDown
            className={`h-3 w-3 shrink-0 text-muted transition-transform duration-200 ${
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
  canUnlockFullSolution?: boolean;
  isActionDisabled?: boolean;
  defaultGemName?: string;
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
  onAddMessageToTodo?: (msg: StoredChatMessage) => void;
  onRegenerateAssistantMessage?: (msg: StoredChatMessage) => void;
  onContinueInterruptedMessage?: (msg: StoredChatMessage) => void;
  onUnlockFullSolution?: () => void;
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
    canUnlockFullSolution = false,
    isActionDisabled = false,
    defaultGemName = '严格苏格拉底导师',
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
    onAddMessageToTodo,
    onRegenerateAssistantMessage,
    onContinueInterruptedMessage,
    onUnlockFullSolution,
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
    const [reasoningOpen, setReasoningOpen] = useState(false);
    const [verifyDetailsOpen, setVerifyDetailsOpen] = useState(false);
    const editTextareaRef = useRef<HTMLTextAreaElement | null>(null);

    useEffect(() => {
      if (!isEditing) return;
      focusElementIfDesktop(editTextareaRef.current, { preventScroll: true });
    }, [isEditing]);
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
            : msg.actionType === 'UNLOCK_FULL_SOLUTION'
              ? '已思考过 · 解锁完整解析'
              : null;

      const fallbackActionDesc =
        msg.actionType === 'STRONG_HINT'
          ? '这步有点卡住了，请给我当前步骤的方法名与起手提示。'
          : msg.actionType === 'SHOW_STEP'
            ? '请仅演示当前卡住的这一小步，下一步交给我自己来算。'
            : msg.actionType === 'UNLOCK_FULL_SOLUTION'
              ? '我已独立思考过，现在请直接给出这道题的完整推导过程与最终答案。'
              : '';

      const canSubmitEdit =
        Boolean(editingDraft.trim()) || Boolean(resolvedImageUrl || msg.assetId || msg.imageDataUrl);

      return (
        <div className="group flex min-w-0 flex-col items-end gap-1 py-1">
          <div className="min-w-0 max-w-[88%] rounded-2xl bg-surface/90 px-4 py-3 text-ink sm:max-w-[78%]">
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
                  ref={editTextareaRef}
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
            <div className="flex items-center justify-end pr-0.5 opacity-60 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
              <button
                type="button"
                data-edit-message-btn="true"
                disabled={isEditDisabled}
                aria-label="编辑并重发该消息"
                title="编辑此消息并重新生成后续回复"
                onClick={() => onStartEditUserMessage(msg)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium text-muted transition-colors hover:bg-surface hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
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
      <div className="group flex min-w-0 w-full flex-col items-start gap-2 py-1.5">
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
        {/* 内嵌沙箱交互组件独立于工具日志折叠态之外，常驻展示于 AI 回复上方 */}
        {widgetRenders.map((entry) => {
          const meta = entry.widgetRender!;
          if (RETIRED_BUILTIN_WIDGET_IDS.has(meta.widgetId)) {
            return (
              <div
                key={meta.instanceKey}
                data-widget-retired={meta.widgetId}
                className="w-full rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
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
                className="w-full rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
              >
                交互组件 <code className="rounded bg-canvas px-1 font-mono text-[11px]">{meta.widgetId}</code> 已停用或被删除，可在创造工坊重新启用。
              </div>
            );
          }
          return (
            <div key={meta.instanceKey} className="w-full">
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

        {/* 无框直接落于画布的 Claude / Perplexity 式正文阅读流 */}
        <div className="min-w-0 w-full">
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <span
              data-assistant-gem-label="true"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-muted"
            >
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full bg-accent"
              />
              <span>{msg.gemName?.trim() || defaultGemName}</span>
            </span>
            {msg.isRemedial && (
              <span className="rounded-md bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-300">
                定向纠偏
              </span>
            )}
            {verifyBadge && (
              <button
                type="button"
                data-math-verify-badge={verifyBadge.verified ? 'verified' : 'mismatch'}
                aria-expanded={verifyDetailsOpen}
                title="点击展开数值验算抽样明细"
                onClick={() => setVerifyDetailsOpen((prev) => !prev)}
                className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                  verifyBadge.verified
                    ? 'bg-[var(--success-soft)] text-[var(--success)] hover:opacity-85'
                    : 'bg-amber-500/15 text-amber-800 hover:bg-amber-500/20 dark:text-amber-300'
                }`}
              >
                <span>
                  {verifyBadge.verified ? '数值验算通过' : '数值验算发现偏差'}
                </span>
                <ChevronDown
                  className={`h-2.5 w-2.5 transition-transform duration-200 ${
                    verifyDetailsOpen ? 'rotate-180' : 'rotate-0'
                  }`}
                />
              </button>
            )}
            {msg.fullSolutionUnlocked && (
              <span className="rounded-md bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent">
                完整解析已解锁
              </span>
            )}
            {msg.stopped && (
              <span className="rounded-md bg-surface px-1.5 py-0.5 text-[10px] font-medium text-muted">
                {msg.interrupted === 'timeout'
                  ? '响应超时已保留'
                  : msg.interrupted === 'network'
                    ? '网络中断已保留'
                    : '已停止生成'}
              </span>
            )}
          </div>

          {verifyBadge && (
            <div
              className="sc-collapse mb-2"
              data-open={verifyDetailsOpen ? 'true' : 'false'}
              aria-hidden={!verifyDetailsOpen}
            >
              <div className="sc-collapse-inner">
                <div
                  data-math-verify-details="true"
                  className="rounded-xl border border-ink/10 bg-canvas/85 p-2.5 text-[11px] text-ink/85"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5 font-mono text-[10px] text-muted">
                    <span>模式：{verifyBadge.mode}</span>
                    {typeof verifyBadge.validPoints === 'number' && (
                      <span>有效点：{verifyBadge.validPoints}</span>
                    )}
                    {typeof verifyBadge.maxError === 'number' &&
                      Number.isFinite(verifyBadge.maxError) && (
                        <span>最大误差：{verifyBadge.maxError.toExponential(2)}</span>
                      )}
                  </div>
                  {verifyBadge.summary && (
                    <p className="mt-1 text-[11px] leading-relaxed text-ink/80">
                      {verifyBadge.summary}
                    </p>
                  )}
                  {verifyBadge.samples && verifyBadge.samples.length > 0 && (
                    <div className="mt-2 overflow-x-auto">
                      <table className="w-full min-w-[240px] border-collapse font-mono text-[10px]">
                        <thead>
                          <tr className="border-b border-ink/10 text-left text-muted">
                            <th className="py-1 pr-2 font-medium">点/项</th>
                            <th className="py-1 pr-2 font-medium">计算值</th>
                            <th className="py-1 pr-2 font-medium">期望值</th>
                            <th className="py-1 font-medium">误差</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-ink/5">
                          {verifyBadge.samples.map((s, idx) => (
                            <tr key={idx}>
                              <td className="py-1 pr-2 text-muted">
                                {s.label ?? (typeof s.x === 'number' ? `x=${s.x}` : `#${idx + 1}`)}
                              </td>
                              <td className="py-1 pr-2">{s.actual ?? '-'}</td>
                              <td className="py-1 pr-2">{s.expected ?? '-'}</td>
                              <td className="py-1">
                                {typeof s.error === 'number'
                                  ? s.error.toExponential(1)
                                  : '-'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {msg.reasoning && msg.reasoning.trim().length > 0 && (
            <div data-reasoning-panel="true" className="mb-2.5">
              <button
                type="button"
                data-reasoning-toggle="true"
                aria-expanded={reasoningOpen}
                onClick={() => setReasoningOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-ink/10 bg-canvas/80 px-2.5 py-1 text-[11px] font-medium text-muted transition-colors hover:border-accent/35 hover:text-ink"
              >
                <Brain className="h-3.5 w-3.5 shrink-0 text-accent" />
                <span>思考过程（默认折叠防剧透）</span>
                <ChevronDown
                  className={`h-3 w-3 shrink-0 transition-transform duration-200 ${
                    reasoningOpen ? 'rotate-180' : 'rotate-0'
                  }`}
                />
              </button>
              <div
                className="sc-collapse"
                data-open={reasoningOpen ? 'true' : 'false'}
                aria-hidden={!reasoningOpen}
              >
                <div className="sc-collapse-inner">
                  <div className="mt-1.5 max-h-60 overflow-y-auto whitespace-pre-wrap rounded-xl border border-ink/10 bg-canvas/75 px-3 py-2 text-[11px] leading-relaxed text-muted">
                    {msg.reasoning}
                  </div>
                </div>
              </div>
            </div>
          )}

          <MathMarkdown content={stripped.cleanContent} />

          {(msg.stopped || msg.interrupted) && (
            <div
              data-stream-interrupted-bar="true"
              className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <span className="truncate">
                  {msg.interruptedMessage ||
                    (msg.interrupted === 'timeout'
                      ? '网络响应超时，已保留当前输出内容。'
                      : msg.interrupted === 'network'
                        ? '连接意外中断，已保留当前输出内容。'
                        : '生成已暂停，已保留当前输出内容。')}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {onContinueInterruptedMessage && (
                  <button
                    type="button"
                    data-continue-stream-btn="true"
                    disabled={isActionDisabled}
                    onClick={() => onContinueInterruptedMessage(msg)}
                    className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-accent-hover disabled:opacity-45"
                  >
                    <Play className="h-3 w-3" />
                    <span>继续生成</span>
                  </button>
                )}
                {isLastAssistantMessage && onRegenerateAssistantMessage && (
                  <button
                    type="button"
                    data-retry-interrupted-btn="true"
                    disabled={isRegenerateDisabled}
                    onClick={() => onRegenerateAssistantMessage(msg)}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-canvas px-2.5 py-1 text-[11px] font-semibold text-amber-900 transition-colors hover:bg-amber-500/15 disabled:opacity-45 dark:text-amber-200"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>重试</span>
                  </button>
                )}
              </div>
            </div>
          )}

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

          <div
            className={`mt-2.5 flex flex-wrap items-center gap-1 transition-opacity ${
              isLastAssistantMessage
                ? 'opacity-85 hover:opacity-100'
                : 'opacity-50 group-hover:opacity-100 focus-within:opacity-100'
            }`}
          >
            <button
              type="button"
              aria-label="复制含 LaTeX 的 Markdown 原文"
              onClick={() => onCopyMessage(msg)}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                isCopied
                  ? 'bg-[var(--success-soft)] text-[var(--success)]'
                  : 'text-muted hover:bg-surface hover:text-ink'
              }`}
            >
              {isCopied ? (
                <>
                  <Check className="h-3.5 w-3.5 shrink-0" />
                  <span>已复制</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 shrink-0" />
                  <span>复制</span>
                </>
              )}
            </button>

            {isLastAssistantMessage && onRegenerateAssistantMessage && (
              <button
                type="button"
                data-regenerate-message-btn="true"
                disabled={isRegenerateDisabled}
                aria-label="重新生成回复"
                title="按当前模型设置与导师策略重新生成此回复"
                onClick={() => onRegenerateAssistantMessage(msg)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-muted transition-colors hover:bg-surface hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                <span>重试</span>
              </button>
            )}

            {flashcardEnabled && onCreateFlashcard && (
              <button
                type="button"
                onClick={() => onCreateFlashcard(msg)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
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
                  ? 'cursor-default bg-[var(--success-soft)] text-[var(--success)]'
                  : 'text-muted hover:bg-surface hover:text-ink'
              }`}
            >
              {msg.manualCollected ? (
                <>
                  <BookmarkCheck className="h-3.5 w-3.5 shrink-0" />
                  <span>已收藏</span>
                </>
              ) : (
                <>
                  <BookmarkPlus className="h-3.5 w-3.5 shrink-0" />
                  <span>收藏</span>
                </>
              )}
            </button>

            {onAddMessageToTodo && (
              <button
                type="button"
                data-add-msg-todo-btn="true"
                onClick={() => onAddMessageToTodo(msg)}
                title="将本题/要点加入今日复习待办"
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
              >
                <ListTodo className="h-3.5 w-3.5 shrink-0" />
                <span>加待办</span>
              </button>
            )}

            {canUnlockFullSolution && onUnlockFullSolution && (
              <button
                type="button"
                data-unlock-full-solution-btn="true"
                disabled={isActionDisabled}
                onClick={() => onUnlockFullSolution()}
                title="确认已独立思考，立即查看本题完整推导过程与最终答案"
                className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-muted transition-colors hover:bg-accent-soft/60 hover:text-accent disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Unlock className="h-3 w-3 shrink-0" />
                <span>查看完整解析</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
);

ChatMessageItem.displayName = 'ChatMessageItem';
