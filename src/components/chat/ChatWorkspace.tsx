import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ImagePlus,
  Lightbulb,
  Loader2,
  Plus,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Sparkles,
  StepForward,
  X,
  ZoomIn
} from 'lucide-react';
import {
  buildSocraticSystemPrompt,
  stripReadyForQuizTag
} from '../../lib/prompts/socratic';
import { LlmServiceError, sendChatCompletion } from '../../services/llm';
import type { SubjectType } from '../../types/rag';
import type { AppSettings } from '../../types/settings';
import { MathMarkdown } from '../common/MathMarkdown';
import { TUTOR_TONE_PRESETS } from '../settings/settingsStorage';
import {
  createChatSession,
  generateChatId,
  loadChatSessions,
  saveChatSessions,
  sessionContainsImages,
  SUBJECT_LABELS,
  toApiChatMessages,
  type ChatSession,
  type SocraticActionType,
  type StoredChatMessage
} from './chatStorage';
import {
  generateDemoSocraticReply,
  WELCOME_SAMPLE_PROBLEMS,
  type WelcomeSampleProblem
} from './demoScript';
import { ImageLightbox } from './ImageLightbox';
import {
  compressImageFile,
  extractImageFileFromClipboard,
  formatByteSize,
  type CompressedImageResult
} from './imageUtils';
import { SessionDrawer } from './SessionDrawer';

export interface ChatWorkspaceProps {
  settings: AppSettings;
  onOpenSettings: () => void;
}

interface ScopedErrorState {
  sessionId: string;
  message: string;
  isVisionHint?: boolean;
}

function buildAutoSessionTitle(text: string, fallback: string): string {
  const plain = text
    .replace(/\$\$[\s\S]*?\$\$/g, ' 公式 ')
    .replace(/\$[^$\n]+?\$/g, ' 公式 ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) return fallback;
  const chars = Array.from(plain);
  return chars.length > 18 ? `${chars.slice(0, 18).join('')}…` : plain;
}

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  settings,
  onOpenSettings
}) => {
  const initialData = useMemo(() => loadChatSessions(), []);
  const [sessions, setSessions] = useState<ChatSession[]>(initialData.sessions);
  const [activeSessionId, setActiveSessionId] = useState<string>(
    initialData.activeSessionId
  );

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const [inputText, setInputText] = useState('');
  const [pendingImage, setPendingImage] = useState<CompressedImageResult | null>(null);
  const [isCompressingImage, setIsCompressingImage] = useState(false);
  const [composerNotice, setComposerNotice] = useState<string | null>(null);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);

  const [sendingSessionId, setSendingSessionId] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<ScopedErrorState | null>(null);

  const requestAbortRef = useRef<AbortController | null>(null);
  const isComposingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const activeSession = useMemo(() => {
    return sessions.find((s) => s.id === activeSessionId) ?? sessions[0];
  }, [sessions, activeSessionId]);

  // 持久化至 localStorage，并响应 QuotaExceededError 降级提示
  useEffect(() => {
    const result = saveChatSessions(sessions, activeSession.id);
    if (result.evictedOldImages) {
      setStorageWarning(
        result.errorMessage ??
          '本地存储空间接近上限，已自动清理早期历史附图以完整保留全部对话文字。'
      );
    } else if (!result.ok && result.errorMessage) {
      setStorageWarning(result.errorMessage);
    }
  }, [sessions, activeSession.id]);

  // 组件卸载时中止进行中的异步请求，防止内存泄漏与状态串台
  useEffect(() => {
    return () => {
      requestAbortRef.current?.abort();
      requestAbortRef.current = null;
    };
  }, []);

  // 自动滚动至最新消息
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [
    activeSession.id,
    activeSession.messages.length,
    sendingSessionId === activeSession.id
  ]);

  // 自动伸缩输入文本框高度
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [inputText]);

  const activeToneLabel =
    TUTOR_TONE_PRESETS.find((t) => t.id === settings.toneConfig.preset)?.label ??
    '温和鼓励';
  const demoMode = settings.modelConfig.demoMode;
  const isSendingAny = sendingSessionId !== null;
  const isActiveSessionSending = sendingSessionId === activeSession.id;
  const activeError =
    errorState && errorState.sessionId === activeSession.id ? errorState : null;
  const escapeButtonsDisabled =
    activeSession.messages.length === 0 || isSendingAny || isCompressingImage;
  const canSend =
    (inputText.trim().length > 0 || Boolean(pendingImage)) &&
    !isSendingAny &&
    !isCompressingImage;

  const executeAssistantRequest = useCallback(
    async (
      targetSessionId: string,
      subject: SubjectType,
      historySnapshot: StoredChatMessage[]
    ) => {
      if (requestAbortRef.current) {
        return;
      }

      const controller = new AbortController();
      requestAbortRef.current = controller;
      setSendingSessionId(targetSessionId);
      setErrorState((prev) => (prev?.sessionId === targetSessionId ? null : prev));

      try {
        let rawContent = '';
        let isDemoReply = false;

        if (settings.modelConfig.demoMode) {
          rawContent = await generateDemoSocraticReply({
            subject,
            toneConfig: settings.toneConfig,
            messages: historySnapshot,
            signal: controller.signal
          });
          isDemoReply = true;
        } else {
          const systemPrompt = buildSocraticSystemPrompt({
            subject,
            toneConfig: settings.toneConfig
          });
          const apiMessages = toApiChatMessages(systemPrompt, historySnapshot);
          const response = await sendChatCompletion(
            settings.modelConfig,
            apiMessages,
            {
              temperature: 0.5,
              signal: controller.signal
            }
          );

          if (!response.content.trim()) {
            throw new LlmServiceError(
              'INVALID_RESPONSE',
              '模型返回了空内容，请点击重试或检查模型配置。'
            );
          }

          rawContent = response.content;
          isDemoReply = Boolean(response.isDemo);
        }

        if (controller.signal.aborted) {
          return;
        }

        const stripped = stripReadyForQuizTag(rawContent);
        const assistantMsg: StoredChatMessage = {
          id: generateChatId('msg'),
          role: 'assistant',
          text: stripped.cleanContent,
          readyForQuiz: stripped.readyForQuiz ? true : undefined,
          isDemo: isDemoReply ? true : undefined,
          createdAt: new Date().toISOString()
        };

        // 严格锁定 targetSessionId 精准写入，切换会话或已删除会话绝不串台
        setSessions((prev) =>
          prev.map((session) =>
            session.id === targetSessionId
              ? {
                  ...session,
                  messages: [...session.messages, assistantMsg],
                  updatedAt: assistantMsg.createdAt
                }
              : session
          )
        );
      } catch (error) {
        if (
          controller.signal.aborted ||
          (error instanceof LlmServiceError && error.code === 'ABORTED')
        ) {
          return;
        }

        const hasImages = sessionContainsImages(historySnapshot);
        const isBadRequest400 =
          error instanceof LlmServiceError &&
          (error.status === 400 || error.code === 'BAD_REQUEST');

        let message =
          error instanceof Error
            ? error.message
            : '请求失败，请检查网络或模型设置后重试。';
        let isVisionHint = false;

        if (hasImages && isBadRequest400) {
          isVisionHint = true;
          message =
            '上游接口返回 HTTP 400，当前所选模型可能不支持图片多模态识图。建议点击右上角设置切换为支持识图的模型（如 deepseek-flash 或 gemini-4-hydrogen），或改用文字输入题目后重试。';
        }

        setErrorState({
          sessionId: targetSessionId,
          message,
          isVisionHint
        });
      } finally {
        if (requestAbortRef.current === controller) {
          requestAbortRef.current = null;
          setSendingSessionId(null);
        }
      }
    },
    [settings.modelConfig, settings.toneConfig]
  );

  const handleImageFile = useCallback(async (file: File) => {
    setComposerNotice(null);
    setIsCompressingImage(true);
    try {
      const compressed = await compressImageFile(file);
      setPendingImage(compressed);
    } catch (error) {
      setComposerNotice(
        error instanceof Error ? error.message : '图片处理失败，请重试。'
      );
    } finally {
      setIsCompressingImage(false);
    }
  }, []);

  const handleFileInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) {
      void handleImageFile(file);
    }
  };

  const handleTextareaPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const imageFile = extractImageFileFromClipboard(event.clipboardData);
    if (!imageFile) return;
    event.preventDefault();
    void handleImageFile(imageFile);
  };

  const handleSendMessage = () => {
    if (!canSend) return;

    const targetSession = activeSession;
    const trimmedText = inputText.trim();
    const attachedImage = pendingImage?.dataUrl;

    const userMsg: StoredChatMessage = {
      id: generateChatId('msg'),
      role: 'user',
      text: trimmedText,
      imageDataUrl: attachedImage,
      createdAt: new Date().toISOString()
    };

    const nextMessages = [...targetSession.messages, userMsg];
    const isDefaultTitle =
      targetSession.messages.length === 0 &&
      targetSession.title === SUBJECT_LABELS[targetSession.subject].defaultTitle;

    const nextTitle = isDefaultTitle
      ? trimmedText
        ? buildAutoSessionTitle(trimmedText, targetSession.title)
        : `${SUBJECT_LABELS[targetSession.subject].short}截图题引导`
      : targetSession.title;

    setSessions((prev) =>
      prev.map((session) =>
        session.id === targetSession.id
          ? {
              ...session,
              title: nextTitle,
              messages: nextMessages,
              updatedAt: userMsg.createdAt
            }
          : session
      )
    );

    setInputText('');
    setPendingImage(null);
    setComposerNotice(null);

    void executeAssistantRequest(
      targetSession.id,
      targetSession.subject,
      nextMessages
    );
  };

  const handleQuickAction = (actionType: SocraticActionType) => {
    if (escapeButtonsDisabled) return;

    const targetSession = activeSession;
    const extraText = inputText.trim();

    const userMsg: StoredChatMessage = {
      id: generateChatId('msg'),
      role: 'user',
      text: extraText,
      actionType,
      createdAt: new Date().toISOString()
    };

    const nextMessages = [...targetSession.messages, userMsg];
    setSessions((prev) =>
      prev.map((session) =>
        session.id === targetSession.id
          ? {
              ...session,
              messages: nextMessages,
              updatedAt: userMsg.createdAt
            }
          : session
      )
    );

    if (extraText) {
      setInputText('');
    }
    setComposerNotice(null);

    void executeAssistantRequest(
      targetSession.id,
      targetSession.subject,
      nextMessages
    );
  };

  const handlePickSampleProblem = (sample: WelcomeSampleProblem) => {
    if (isSendingAny || isCompressingImage) return;

    const targetSession = activeSession;
    const userMsg: StoredChatMessage = {
      id: generateChatId('msg'),
      role: 'user',
      text: sample.promptText,
      createdAt: new Date().toISOString()
    };

    const nextMessages = [...targetSession.messages, userMsg];

    setSessions((prev) =>
      prev.map((session) =>
        session.id === targetSession.id
          ? {
              ...session,
              subject: sample.subject,
              title: sample.sessionTitle,
              messages: nextMessages,
              updatedAt: userMsg.createdAt
            }
          : session
      )
    );
    setComposerNotice(null);

    void executeAssistantRequest(targetSession.id, sample.subject, nextMessages);
  };

  const handleRetryLastTurn = () => {
    if (isSendingAny || activeSession.messages.length === 0) return;
    void executeAssistantRequest(
      activeSession.id,
      activeSession.subject,
      activeSession.messages
    );
  };

  const handleCreateSession = (params: { title: string; subject: SubjectType }) => {
    const created = createChatSession(params);
    setSessions((prev) => [created, ...prev]);
    setActiveSessionId(created.id);
    setPendingImage(null);
    setComposerNotice(null);
  };

  const handleDeleteSession = (deletedId: string) => {
    if (sendingSessionId === deletedId) {
      requestAbortRef.current?.abort();
      requestAbortRef.current = null;
      setSendingSessionId(null);
    }

    setErrorState((prev) => (prev?.sessionId === deletedId ? null : prev));

    setSessions((prev) => {
      const remaining = prev.filter((session) => session.id !== deletedId);
      if (remaining.length === 0) {
        const replacement = createChatSession({ subject: 'calculus' });
        setActiveSessionId(replacement.id);
        return [replacement];
      }
      if (activeSessionId === deletedId) {
        const sorted = [...remaining].sort(
          (a, b) =>
            new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
        );
        setActiveSessionId(sorted[0].id);
      }
      return remaining;
    });
  };

  const handleTextareaKeyDown = (
    event: React.KeyboardEvent<HTMLTextAreaElement>
  ) => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    if (isComposingRef.current || event.nativeEvent.isComposing) return;
    event.preventDefault();
    handleSendMessage();
  };

  return (
    <>
      <main className="mx-auto flex w-full max-w-3xl min-w-0 flex-1 flex-col gap-3 px-3 py-3 sm:px-4 sm:py-4">
        {/* 顶部紧凑会话条 */}
        <section className="flex min-w-0 items-center justify-between gap-2 rounded-2xl border border-slate-200/80 bg-white px-3 py-2 shadow-sm">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-xl py-0.5 text-left transition-colors hover:text-indigo-700"
            title="点击展开会话列表与新建主题"
          >
            <span
              className={`inline-flex shrink-0 items-center rounded-lg px-2 py-0.5 text-[11px] font-semibold ${
                activeSession.subject === 'calculus'
                  ? 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-200/80'
                  : 'bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200/80'
              }`}
            >
              {SUBJECT_LABELS[activeSession.subject].short}
            </span>
            <span className="truncate text-xs font-semibold text-slate-900 sm:text-sm">
              {activeSession.title}
            </span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          </button>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenSettings}
              className="hidden items-center gap-1 rounded-lg border border-slate-200/80 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 sm:inline-flex"
              title="点击调整回答语气或模型接口"
            >
              <SlidersHorizontal className="h-3 w-3 text-slate-400" />
              <span>{activeToneLabel}</span>
            </button>

            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="inline-flex items-center gap-1 rounded-xl border border-indigo-200/80 bg-indigo-50/70 px-2.5 py-1 text-xs font-semibold text-indigo-700 transition-colors hover:bg-indigo-100/80"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="whitespace-nowrap">会话</span>
            </button>
          </div>
        </section>

        {/* 存储空间降级温和提示 */}
        {storageWarning && (
          <div className="flex items-start justify-between gap-2 rounded-xl border border-amber-200/80 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <p className="leading-relaxed">{storageWarning}</p>
            </div>
            <button
              type="button"
              aria-label="关闭存储提示"
              onClick={() => setStorageWarning(null)}
              className="shrink-0 rounded-lg p-0.5 text-amber-700 hover:bg-amber-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* 空会话欢迎态与 2 道一键示例题 */}
        {activeSession.messages.length === 0 ? (
          <section className="flex min-w-0 flex-1 flex-col justify-center gap-3.5 py-2">
            <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-5">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                  <BookOpen className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-bold text-slate-900 sm:text-base">
                      苏格拉底防剧透解题引导
                    </h2>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        demoMode
                          ? 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200/80'
                          : 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-200/80'
                      }`}
                    >
                      <Sparkles className="h-3 w-3" />
                      {demoMode
                        ? '免 Key 演示中'
                        : settings.modelConfig.model.trim() || '真实模型'}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600 sm:text-sm">
                    每次只拆解 1 个关键观察点，不直接剧透答案。支持直接粘贴题目截图（
                    <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px]">
                      Ctrl+V
                    </code>
                    ）或上传照片；当前语气：
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="font-semibold text-indigo-600 underline decoration-indigo-300 underline-offset-2 hover:text-indigo-700"
                    >
                      {activeToneLabel}
                    </button>
                    {settings.toneConfig.customNote.trim()
                      ? `（${settings.toneConfig.customNote.trim()}）`
                      : ''}
                    。
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <p className="px-1 text-xs font-semibold text-slate-500">
                一键体验双学科经典题（点击即发起首轮防剧透引导）：
              </p>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {WELCOME_SAMPLE_PROBLEMS.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    disabled={isSendingAny || isCompressingImage}
                    onClick={() => handlePickSampleProblem(sample)}
                    className="group flex min-w-0 flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-3.5 text-left shadow-sm transition-all hover:border-indigo-300 hover:shadow disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <div className="min-w-0 w-full">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center rounded-lg px-2 py-0.5 text-[11px] font-semibold ${
                            sample.subject === 'calculus'
                              ? 'bg-indigo-50 text-indigo-700'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {sample.badge}
                        </span>
                        <span className="text-[11px] font-medium text-indigo-600 transition-transform group-hover:translate-x-0.5">
                          开始引导 →
                        </span>
                      </div>
                      <h3 className="mt-2 text-xs font-semibold text-slate-900 sm:text-sm">
                        {sample.title}
                      </h3>
                      <div className="mt-1.5 min-w-0 text-slate-700">
                        <MathMarkdown
                          content={sample.previewMarkdown}
                          className="text-[13px] leading-6"
                        />
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </section>
        ) : (
          /* 对话消息流 */
          <section
            aria-label="解题对话记录"
            className="flex min-w-0 flex-1 flex-col gap-3 pb-2"
          >
            {activeSession.messages.map((msg) => {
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
                  <div key={msg.id} className="flex min-w-0 justify-end">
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

                      {msg.imageDataUrl && (
                        <button
                          type="button"
                          onClick={() => setLightboxUrl(msg.imageDataUrl ?? null)}
                          className="group relative mb-2 block overflow-hidden rounded-xl border border-indigo-200/70 bg-white"
                          title="点击查看大图"
                        >
                          <img
                            src={msg.imageDataUrl}
                            alt="用户上传的题目截图"
                            className="max-h-48 max-w-full object-contain"
                          />
                          <span className="absolute right-1.5 bottom-1.5 inline-flex items-center gap-1 rounded-lg bg-slate-900/65 px-2 py-0.5 text-[10px] font-medium text-white opacity-90 transition-opacity group-hover:opacity-100">
                            <ZoomIn className="h-3 w-3" />
                            查看大图
                          </span>
                        </button>
                      )}

                      {!msg.imageDataUrl && msg.imageEvicted && (
                        <p className="mb-1.5 rounded-lg bg-white/70 px-2 py-1 text-[11px] text-slate-500">
                          [历史题目截图已为节省存储空间自动清理]
                        </p>
                      )}

                      {msg.text.trim() ? (
                        <MathMarkdown
                          content={msg.text}
                          className="text-[14px] text-slate-900 sm:text-[15px]"
                        />
                      ) : msg.imageDataUrl ? (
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

              return (
                <div key={msg.id} className="flex min-w-0 flex-col items-start">
                  <div className="min-w-0 w-full max-w-[95%] rounded-2xl rounded-tl-md border border-slate-200/80 bg-white px-3.5 py-3 shadow-sm sm:max-w-[88%] sm:px-4">
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-indigo-600 text-[10px] font-bold text-white">
                          SC
                        </span>
                        <span className="text-xs font-semibold text-slate-700">
                          苏格拉底助教
                        </span>
                      </div>
                      {msg.isDemo && (
                        <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                          演示剧本
                        </span>
                      )}
                    </div>

                    <MathMarkdown content={stripped.cleanContent} />

                    {/* 完成态状态条（为迭代 3 变式选择题检测预留挂载口） */}
                    {isCompleted && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200/90 bg-emerald-50/90 px-3 py-2 text-xs text-emerald-800">
                        <div className="flex items-center gap-1.5 font-semibold">
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                          <span>本题引导完成 · 核心思路已打通</span>
                        </div>
                        <span className="rounded-lg border border-emerald-200 bg-white/85 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                          变式单选检测（待迭代 3 接入）
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {/* AI 生成中加载气泡（仅当前请求归属会话可见，防串台） */}
            {isActiveSessionSending && (
              <div className="flex min-w-0 justify-start">
                <div className="inline-flex items-center gap-2 rounded-2xl rounded-tl-md border border-slate-200/80 bg-white px-3.5 py-2.5 text-xs text-slate-600 shadow-sm">
                  <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
                  <span>正在构思下一步防剧透引导…</span>
                </div>
              </div>
            )}

            {/* 错误重试提示卡（仅当前会话可见） */}
            {activeError && (
              <div
                role="alert"
                className="rounded-2xl border border-rose-200 bg-rose-50/95 p-3.5 text-xs text-rose-800 shadow-sm"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-rose-900">本次请求未能完成</p>
                    <p className="mt-1 leading-relaxed break-words">
                      {activeError.message}
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleRetryLastTurn}
                        disabled={isSendingAny}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-rose-700 disabled:opacity-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        点击重试
                      </button>
                      {(activeError.isVisionHint || !demoMode) && (
                        <button
                          type="button"
                          onClick={onOpenSettings}
                          className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50"
                        >
                          打开设置检查模型
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </section>
        )}
      </main>

      {/* 底部固定输入栏 + 防卡死快捷操作栏（适配 375px 屏与安全区） */}
      <footer className="sticky bottom-0 z-10 w-full border-t border-slate-200/80 bg-white/95 backdrop-blur">
        <div className="safe-bottom mx-auto w-full max-w-3xl space-y-2 px-3 pt-2 sm:px-4">
          {/* 防卡死快捷逃生栏 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={escapeButtonsDisabled}
                onClick={() => handleQuickAction('STRONG_HINT')}
                title={
                  activeSession.messages.length === 0
                    ? '先发出一道题目后可使用强提示'
                    : '获取当前步骤方法名与起手变形（不剧透答案）'
                }
                className="inline-flex items-center gap-1 rounded-xl border border-amber-200/90 bg-amber-50/90 px-2.5 py-1 text-xs font-semibold text-amber-800 transition-colors hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Lightbulb className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span>给个强提示</span>
              </button>

              <button
                type="button"
                disabled={escapeButtonsDisabled}
                onClick={() => handleQuickAction('SHOW_STEP')}
                title={
                  activeSession.messages.length === 0
                    ? '先发出一道题目后可查看当前步解析'
                    : '仅演示当前卡住的这一步，随后把下一步交给你'
                }
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:border-indigo-200 hover:bg-indigo-50/70 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <StepForward className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                <span>看当前步解析</span>
              </button>
            </div>

            {sendingSessionId && sendingSessionId !== activeSession.id && (
              <span className="text-[11px] font-medium text-indigo-600">
                另一会话正在生成回复…
              </span>
            )}
          </div>

          {/* 贴图/压缩错误轻提示 */}
          {composerNotice && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs text-rose-700">
              <span className="min-w-0 truncate">{composerNotice}</span>
              <button
                type="button"
                aria-label="关闭提示"
                onClick={() => setComposerNotice(null)}
                className="shrink-0 rounded p-0.5 hover:bg-rose-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* 待发压缩图片预览条 */}
          {(isCompressingImage || pendingImage) && (
            <div className="flex items-center gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50 p-2">
              {isCompressingImage ? (
                <div className="flex items-center gap-2 px-1 py-1 text-xs text-slate-600">
                  <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
                  <span>正在白底压缩题目截图…</span>
                </div>
              ) : (
                pendingImage && (
                  <>
                    <button
                      type="button"
                      onClick={() => setLightboxUrl(pendingImage.dataUrl)}
                      className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-white"
                      title="点击放大预览待发截图"
                    >
                      <img
                        src={pendingImage.dataUrl}
                        alt="待发送题目截图缩略图"
                        className="h-full w-full object-cover"
                      />
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-slate-800">
                        已就绪 · 可直接点发送或补充说明
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {pendingImage.width}×{pendingImage.height} · 约{' '}
                        {formatByteSize(pendingImage.approxBytes)}（JPEG 已压缩）
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label="移除待发送图片"
                      onClick={() => setPendingImage(null)}
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </>
                )
              )}
            </div>
          )}

          {/* 主输入栏 */}
          <div className="flex items-end gap-2 rounded-2xl border border-slate-200 bg-slate-50/80 px-2.5 py-2 transition-colors focus-within:border-indigo-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-indigo-600/15">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileInputChange}
              className="hidden"
            />
            <button
              type="button"
              aria-label="上传题目截图"
              title="上传题目图片（也支持在输入框直接 Ctrl+V 粘贴截图）"
              disabled={isCompressingImage || isSendingAny}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-indigo-600 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <ImagePlus className="h-4 w-4" />
            </button>

            <textarea
              ref={textareaRef}
              rows={1}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onPaste={handleTextareaPaste}
              onKeyDown={handleTextareaKeyDown}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={() => {
                isComposingRef.current = false;
              }}
              placeholder="输入题目、你的思路，或 Ctrl+V 粘贴题目截图…"
              className="max-h-28 min-w-0 flex-1 resize-none bg-transparent py-1 text-sm leading-6 text-slate-900 placeholder:text-slate-400 focus:outline-none"
            />

            <button
              type="button"
              aria-label="发送消息"
              disabled={!canSend}
              onClick={handleSendMessage}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400"
            >
              {isActiveSessionSending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      </footer>

      <SessionDrawer
        open={drawerOpen}
        sessions={sessions}
        activeSessionId={activeSession.id}
        sendingSessionId={sendingSessionId}
        onSelectSession={(id) => {
          setActiveSessionId(id);
          setComposerNotice(null);
        }}
        onCreateSession={handleCreateSession}
        onDeleteSession={handleDeleteSession}
        onClose={() => setDrawerOpen(false)}
      />

      <ImageLightbox src={lightboxUrl} onClose={() => setLightboxUrl(null)} />
    </>
  );
};
