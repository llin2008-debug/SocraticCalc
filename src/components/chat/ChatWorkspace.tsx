import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import {
  AlertCircle,
  ArrowDown,
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Download,
  FileUp,
  ImagePlus,
  Lightbulb,
  Loader2,
  Plus,
  Puzzle,
  RotateCcw,
  Send,
  Settings,
  Sigma,
  Sparkles,
  Square,
  StepForward,
  Wrench,
  X
} from 'lucide-react';
import {
  buildRemedialPrompt,
  buildVariantQuizPrompt,
  parseVariantQuizJson,
  summarizeConversationForQuiz,
  type QuizOptionKey,
  type VariantQuiz
} from '../../lib/prompts/quiz';
import {
  sanitizeStreamingAssistantText,
  stripReadyForQuizTag
} from '../../lib/prompts/socratic';
import { runAgentTurn } from '../../lib/agent/agentRunner';
import {
  loadTutorGuidanceMode,
  saveTutorGuidanceMode,
  TUTOR_GUIDANCE_MODE_EVENT,
  TUTOR_GUIDANCE_MODE_OPTIONS,
  type TutorGuidanceMode
} from '../../lib/prompts/tutorModeStorage';
import {
  clearCompactionCache,
  compactConversationHistory
} from '../../lib/agent/contextCompactor';
import { appendQuickDailyTodo } from '../../lib/db/studyPlanRepo';
import {
  AGENT_TOOL_DEFINITIONS,
  executeToolUndo
} from '../../lib/agent/toolRegistry';
import {
  BUILTIN_GEM_IDS,
  importDeclarativePluginJson,
  isFastTrackGemId,
  listDeclarativePlugins
} from '../../lib/plugins/pluginRepo';
import {
  DEFAULT_SEARCH_CONFIG,
  getQuotaLimits
} from '../../lib/search/searchConfigStorage';
import {
  focusElementIfDesktop,
  shouldAllowAutoFocus
} from '../../lib/ui/mobileFocusGuard';
import {
  classifySubjectStrongMatch,
  loadSubjects,
  UNCLASSIFIED_SUBJECT_ID
} from '../../lib/subjects/subjectStorage';
import { saveDataUrlAsAsset } from '../../lib/db/assets';
import {
  getExamSet,
  getQuestion,
  listQuestionsByExamSet,
  updateQuestion
} from '../../lib/db/examSetRepo';
import {
  getAllExamChunks,
  loadExamDocumentsAsync
} from '../../lib/rag/examStorage';
import {
  DEFAULT_MIN_SCORE,
  retrieveExamChunks
} from '../../lib/rag/retriever';
import {
  LlmServiceError,
  sendChatCompletion,
  sendChatCompletionStream
} from '../../services/llm';
import { exportSessionAsMarkdown } from '../../services/exportMarkdown';
import {
  addMistake,
  formatVariantQuizQuestionForMistake
} from '../../services/mistakeStorage';
import type {
  ExamSet,
  PendingExamQuestionLaunch,
  QuestionItem,
  QuestionStatus
} from '../../types/examSet';
import type { AgentToolTraceEntry, CanvasArtifactMeta } from '../../types/agent';
import type { RetrievalResult, SubjectType } from '../../types/rag';
import type {
  ActiveQuickCommand,
  DeclarativePlugin,
  GemPlugin,
  WidgetPlugin
} from '../../types/plugin';
import type { SearchAndAgentConfig } from '../../types/search';
import type { AppSettings } from '../../types/settings';
import type { SubjectDefinition } from '../../types/subject';
import { MathMarkdown } from '../common/MathMarkdown';
import { SubjectBadgePicker } from '../common/SubjectBadgePicker';
import type { PendingExamProblem } from '../rag/ExamBankView';
import { AgentToolTraceCard } from './AgentToolTraceCard';
import {
  ChatMessageItem,
  getMathVerificationBadgeMeta,
  RagCitationsBar
} from './ChatMessageItem';
import {
  ExamQuestionContextBar,
  ExamQuestionStarterCard
} from './ExamQuestionContextBar';
import {
  createChatSession,
  DEFAULT_UNCLASSIFIED_TITLE,
  formatRelatedExamTitle,
  generateChatId,
  sessionContainsImages,
  SUBJECT_LABELS,
  type ChatSession,
  type SocraticActionType,
  type StoredChatMessage,
  type StoredRagCitation,
  type StoredVariantQuizState
} from './chatStorage';
import {
  WELCOME_AGENT_DEMOS,
  WELCOME_SAMPLE_PROBLEMS,
  type WelcomeAgentDemoItem,
  type WelcomeSampleProblem
} from './demoWelcomeData';
import { ImageLightbox } from './ImageLightbox';
import { PostSolveReviewCard } from './PostSolveReviewCard';
import { FlashcardCreateModal } from '../plugins/FlashcardCreateModal';
import { buildPostSolveReviewSummary } from '../../lib/chat/reviewSummary';
import {
  extractImageFileFromClipboard,
  formatByteSize
} from './imageUtils';
import {
  compressImageFile,
  type CompressedImageData
} from '../../lib/media/imageCompress';
import { SessionDrawer } from './SessionDrawer';
import {
  computeMathTemplateInsertion,
  type MathSymbolGroup,
  type MathSymbolTemplate
} from './MathSymbolBar';
import { VariantQuizCard } from './VariantQuizCard';

const LazyMathLivePopover = React.lazy(() =>
  import('./MathLivePopover').then((m) => ({ default: m.MathLivePopover }))
);
const LazyCanvasSplitPane = React.lazy(() =>
  import('../widgets/CanvasSplitPane').then((m) => ({
    default: m.CanvasSplitPane
  }))
);

interface SlashCommandItem {
  id: 'create' | 'taylor' | 'canvas' | 'mistakes' | 'search';
  command: string;
  label: string;
  description: string;
}

const SLASH_COMMANDS: ReadonlyArray<SlashCommandItem> = [
  {
    id: 'create',
    command: '/create',
    label: '创造插件 / Skill / Canvas',
    description: '跳转到「创造工坊」开始定制专属学习工具'
  },
  {
    id: 'taylor',
    command: '/taylor',
    label: '泰勒展开逐阶逼近 Canvas（高数）',
    description: '可视化 sin x、eˣ 与 ln(1+x) 逐阶逼近、截断误差与收敛边界'
  },
  {
    id: 'canvas',
    command: '/canvas',
    label: '打开分屏数学 Canvas 演示（线代）',
    description: '演示「正交变换法 vs 配方法」几何变形对比'
  },
  {
    id: 'mistakes',
    command: '/mistakes',
    label: '联动错题本与抽认卡复盘',
    description: '让助教查阅本地错题并生成复习卡片与长期记忆'
  },
  {
    id: 'search',
    command: '/search',
    label: '联网检索公开资料',
    description: '填入联网检索草稿，通过受控 /api/search 查证定理'
  }
];

export interface ChatWorkspaceControlHandle {
  abortActiveRequest: (reason: 'session_switch' | 'session_delete') => void;
  getSendingSessionId: () => string | null;
  clearDeletedSessionState: (sessionId: string) => void;
  focusComposer: () => void;
  openFormulaKeyboard: () => void;
  attachImageFile: (file: File) => void;
  closeCanvasSplitPane: () => void;
}

export interface ChatWorkspaceProps {
  sessions: ChatSession[];
  activeSessionId: string;
  isHydrated: boolean;
  storageWarning: string | null;
  onDismissStorageWarning: () => void;
  setSessions: React.Dispatch<React.SetStateAction<ChatSession[]>>;
  setActiveSessionId: React.Dispatch<React.SetStateAction<string>>;
  onCreateSession: (params?: {
    title?: string;
    subject?: SubjectType;
    subjectId?: string;
    sessionKind?: 'study' | 'creator';
  }) => void;
  onSelectSession: (sessionId: string) => void;
  onRenameSession: (sessionId: string, newTitle: string) => void;
  onUpdateSessionSubject?: (
    sessionId: string,
    subjectId: string,
    baseSubject: SubjectType
  ) => void;
  onDeleteSession: (sessionId: string) => void;
  subjects?: ReadonlyArray<SubjectDefinition>;
  controlRef?: React.MutableRefObject<ChatWorkspaceControlHandle | null>;
  onSendingSessionChange?: (sessionId: string | null) => void;
  onExamSetsMutated?: () => void;
  settings: AppSettings;
  onOpenSettings: () => void;
  enabledGems?: GemPlugin[];
  activeGem?: GemPlugin | null;
  onSelectGem?: (gemId: string) => void;
  onOpenPluginManager?: () => void;
  onOpenStudio?: (subTab?: 'create' | 'lab' | 'manage') => void;
  extraSymbolGroups?: MathSymbolGroup[];
  quickCommands?: ActiveQuickCommand[];
  enabledWidgets?: WidgetPlugin[];
  flashcardEnabled?: boolean;
  searchConfig?: SearchAndAgentConfig;
  memoryInjectionEnabled?: boolean;
  onChangeSearchConfig?: (next: SearchAndAgentConfig) => void;
  onNavigateTab?: (tab: 'rag' | 'flashcards' | 'memory' | 'notebook' | 'studio') => void;
  onStorageMutated?: () => void;
  onPluginsChanged?: (nextPlugins: DeclarativePlugin[]) => void;
  pendingSessionJump?: { sessionId: string; nonce: number } | null;
  onConsumePendingSessionJump?: () => void;
  pendingExamProblem?: PendingExamProblem | null;
  onConsumePendingProblem?: () => void;
  pendingExamQuestion?: PendingExamQuestionLaunch | null;
  onConsumePendingExamQuestion?: () => void;
  onBackToExamSet?: (examSetId: string) => void;
  onOpenPdfInCropWorkbench?: (pdfFile: File) => void;
  onControlReady?: () => void;
  onHandOffToAgent?: (payload: {
    sessionId: string;
    sessionTitle: string;
    draftPrompt: string;
  }) => void;
  storageRevision?: number;
  isVisible?: boolean;
}

interface ScopedErrorState {
  sessionId: string;
  message: string;
  isVisionHint?: boolean;
}

interface FailedRemedialContext {
  sessionId: string;
  subject: SubjectType;
  quiz: VariantQuiz;
  selectedOption: QuizOptionKey;
}

interface ToastNoticeState {
  text: string;
  tone: 'emerald' | 'amber';
}

interface StreamingDraftState {
  id: string;
  sessionId: string;
  rawText: string;
  reasoningText?: string;
  gemName?: string;
  isDemo: boolean;
  isRemedial?: boolean;
  continuingMessageId?: string;
  ragCitations?: StoredRagCitation[];
  toolTrace?: AgentToolTraceEntry[];
  relatedExamTitle?: string;
}

type AbortReason =
  | 'user_stop'
  | 'session_switch'
  | 'session_delete'
  | 'unmount'
  | 'regenerate';

const AUTO_TITLE_MAX_CHARS = 14;

const AUTO_TITLE_LEADING_PUNCT_REGEX = /^[“"‘'「『【（(：:,，、\s]+/;
const AUTO_TITLE_TRAILING_PUNCT_REGEX = /[？?。！!；;：:，,、]+$/;
const AUTO_TITLE_STRIP_PREFIXES: ReadonlyArray<string> = [
  '麻烦帮我',
  '能不能帮我',
  '可以帮我',
  '我想问一下',
  '给我解释一下',
  '给我讲一下',
  '给我讲讲',
  '联网搜索一下',
  '联网查一下',
  '联网搜一下',
  '用可视化方式直观',
  '用几何方式直观',
  '用可视化方式',
  '用几何方式',
  '请帮我',
  '请给我',
  '我想了解',
  '我想问',
  '解释一下',
  '说明一下',
  '介绍一下',
  '分析一下',
  '梳理一下',
  '总结一下',
  '对比一下',
  '比较一下',
  '搜索一下',
  '联网查',
  '查一下',
  '搜一下',
  '讲一下',
  '看一下',
  '问一下',
  '能不能',
  '直观地',
  '帮我',
  '帮忙',
  '麻烦',
  '请问',
  '能否',
  '可以',
  '给我',
  '查查',
  '直观',
  '讲讲',
  '看看',
  '请',
  '帮'
];

interface Stage2TitleNamingContext {
  stage1Title: string;
  firstUserText: string;
  hasImage: boolean;
}

const DEFAULT_PLACEHOLDER_TITLES = new Set<string>([
  DEFAULT_UNCLASSIFIED_TITLE,
  SUBJECT_LABELS.calculus.defaultTitle,
  SUBJECT_LABELS.linalg.defaultTitle,
  '新会话',
  '未命名会话',
  '高等数学会话',
  '线性代数会话',
  '高数会话',
  '线代会话',
  '高等数学',
  '线性代数'
]);

function isDefaultPlaceholderTitle(title: string, subject: SubjectType): boolean {
  const trimmed = title.trim();
  if (!trimmed) return true;
  if (trimmed === SUBJECT_LABELS[subject].defaultTitle) return true;
  return DEFAULT_PLACEHOLDER_TITLES.has(trimmed);
}

function stripAutoTitleCommandPrefixes(raw: string): string {
  let current = raw.trim();
  let changed = true;
  let guard = 0;

  while (changed && guard < 8) {
    changed = false;
    guard += 1;

    const noLeadPunct = current.replace(AUTO_TITLE_LEADING_PUNCT_REGEX, '');
    if (noLeadPunct !== current) {
      current = noLeadPunct;
      changed = true;
    }

    for (const prefix of AUTO_TITLE_STRIP_PREFIXES) {
      if (current.startsWith(prefix)) {
        const rest = current.slice(prefix.length).replace(AUTO_TITLE_LEADING_PUNCT_REGEX, '');
        if (Array.from(rest).length >= 2) {
          current = rest;
          changed = true;
          break;
        }
      }
    }
  }

  return current.replace(AUTO_TITLE_TRAILING_PUNCT_REGEX, '').trim();
}

function buildAutoSessionTitle(
  text: string,
  fallback: string,
  maxChars = AUTO_TITLE_MAX_CHARS
): string {
  const normalized = text
    .replace(
      /\\begin\{(?:pmatrix|bmatrix|vmatrix|Bmatrix|Vmatrix|matrix|array)\}[\s\S]*?\\end\{(?:pmatrix|bmatrix|vmatrix|Bmatrix|Vmatrix|matrix|array)\}/g,
      ' 矩阵 '
    )
    .replace(/\$\$/g, ' ')
    .replace(/\$/g, ' ')
    .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '$1/$2')
    .replace(/\\int\b/g, '∫')
    .replace(/\\sum\b/g, '∑')
    .replace(/\\sqrt\b/g, '√')
    .replace(/\\lim\b/g, 'lim')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/[{}#>*`]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) return fallback;
  const stripped = stripAutoTitleCommandPrefixes(normalized);
  const candidate = Array.from(stripped).length >= 2 ? stripped : normalized;
  const chars = Array.from(candidate);
  return chars.length > maxChars
    ? `${chars.slice(0, maxChars).join('')}…`
    : candidate;
}

/**
 * 清洗阶段二 LLM 生成的精简会话标题：剥离 <think>、Markdown 符号、首尾引号与末尾句号
 */
export function sanitizeRefinedSessionTitle(raw: string): string | null {
  if (!raw) return null;
  const withoutThink = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
    .replace(/<think>[\s\S]*$/gi, ' ')
    .trim();
  const firstLine = withoutThink
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return null;

  const cleaned = firstLine
    .replace(/^(?:标题|主题|对话标题|会话标题)\s*[:：]\s*/i, '')
    .replace(/[*_`#>]+/g, '')
    .replace(/^[“”"'‘’「」『』《》【】()（）\s]+/, '')
    .replace(/[“”"'‘’「」『』《》【】()（）\s]+$/, '')
    .replace(/[。！？?!；;：:，,]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  const chars = Array.from(cleaned);
  if (chars.length < 2) return null;
  return chars.length > AUTO_TITLE_MAX_CHARS
    ? chars.slice(0, AUTO_TITLE_MAX_CHARS).join('')
    : cleaned;
}

/**
 * 规范化从 Canvas / 交互组件插入的 LaTeX 文本：
 * - 若首尾已是 $...$ / $$...$$ 或文本中已含成对公式定界符（如 functionPlot 图文混排），原样保留避免双包
 * - 若为 \[...\] / \(...\) 转为 $$...$$ / $...$
 * - 若为纯裸公式则自动补齐 $...$（多行或含 \begin{ 环境则补为 $$...$$）
 */
export function normalizeInsertedLatex(raw: string): string {
  const cleaned = raw.trim();
  if (!cleaned) return '';

  if (
    (cleaned.startsWith('$$') && cleaned.endsWith('$$') && cleaned.length > 4) ||
    (cleaned.startsWith('$') &&
      cleaned.endsWith('$') &&
      cleaned.length > 2 &&
      !cleaned.startsWith('$$'))
  ) {
    return cleaned;
  }

  if (cleaned.startsWith('\\[') && cleaned.endsWith('\\]') && cleaned.length > 4) {
    return `$$${cleaned.slice(2, -2).trim()}$$`;
  }
  if (cleaned.startsWith('\\(') && cleaned.endsWith('\\)') && cleaned.length > 4) {
    return `$${cleaned.slice(2, -2).trim()}$`;
  }

  if (/\$\$[\s\S]+?\$\$|\$[^$\n]+?\$/.test(cleaned)) {
    return cleaned;
  }

  if (cleaned.includes('\n') || /\\begin\{/.test(cleaned)) {
    return `$$\n${cleaned}\n$$`;
  }

  return `$${cleaned}$`;
}

const TYPICAL_LATEX_CMD_REGEX =
  /\\(?:d?frac|t?frac|sqrt|sum|i?i?nt|oint|lim|partial|nabla|sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|ln|log|exp|alpha|beta|gamma|delta|epsilon|varepsilon|theta|lambda|mu|pi|sigma|phi|varphi|omega|infty|to|rightarrow|Rightarrow|Leftrightarrow|cdot|times|div|pm|leq?|geq?|neq|approx|equiv|sim|begin|end|mathbb|mathrm|mathbf|mathcal|operatorname|text|vec|hat|bar|tilde|overline|underline|left|right|binom)(?![a-zA-Z])/;

const COMPOSER_MATH_SEGMENT_REGEX = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g;
const COMPOSER_CJK_CHAR_REGEX = /[\u4e00-\u9fff]/;

interface ComposerPreviewToken {
  type: 'text' | 'math';
  value: string;
  displayMode?: boolean;
}

function tokenizeComposerFormulaPreview(raw: string): ComposerPreviewToken[] | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const hasPairedDollar = /\$\$[\s\S]+?\$\$|\$[^$\n]+?\$/.test(trimmed);
  if (hasPairedDollar) {
    const parts = trimmed.split(COMPOSER_MATH_SEGMENT_REGEX);
    const tokens: ComposerPreviewToken[] = [];
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      if (!part) continue;
      if (i % 2 === 1) {
        const isBlock = part.startsWith('$$') && part.endsWith('$$');
        const inner = isBlock ? part.slice(2, -2).trim() : part.slice(1, -1).trim();
        if (!inner) continue;
        tokens.push({
          type: 'math',
          value: katex.renderToString(inner, {
            displayMode: false,
            throwOnError: false,
            strict: false
          }),
          displayMode: isBlock
        });
      } else {
        tokens.push({ type: 'text', value: part });
      }
    }
    return tokens.some((t) => t.type === 'math') ? tokens : null;
  }

  if (!TYPICAL_LATEX_CMD_REGEX.test(trimmed) || trimmed.includes('$')) {
    return null;
  }

  // 无 $ 的纯裸 LaTeX 命令（不含中文字符）时整段尝试 renderToString
  if (!COMPOSER_CJK_CHAR_REGEX.test(trimmed.replace(/\\text\{[^}]*\}/g, ''))) {
    return [
      {
        type: 'math',
        value: katex.renderToString(trimmed, {
          displayMode: false,
          throwOnError: false,
          strict: false
        })
      }
    ];
  }

  // 混含中文与裸 LaTeX 时，仅将裸命令片段渲染为 KaTeX，中文保持纯文本节点
  const bareRegex =
    /(?:[0-9a-zA-Z+\-=/^_()]*\\[a-zA-Z]+(?:\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\})*(?:[_^](?:\{[^{}]*\}|[0-9a-zA-Z]))*[0-9a-zA-Z+\-=/^_()'"]*)/g;
  const tokens: ComposerPreviewToken[] = [];
  let cursor = 0;
  for (const match of trimmed.matchAll(bareRegex)) {
    const start = match.index ?? 0;
    const rawSpan = match[0];
    if (!TYPICAL_LATEX_CMD_REGEX.test(rawSpan)) continue;
    if (start > cursor) {
      tokens.push({ type: 'text', value: trimmed.slice(cursor, start) });
    }
    tokens.push({
      type: 'math',
      value: katex.renderToString(rawSpan, {
        displayMode: false,
        throwOnError: false,
        strict: false
      })
    });
    cursor = start + rawSpan.length;
  }
  if (cursor < trimmed.length) {
    tokens.push({ type: 'text', value: trimmed.slice(cursor) });
  }
  return tokens.some((t) => t.type === 'math') ? tokens : null;
}

/**
 * 复制文本至剪贴板，兼容非 HTTPS 局域网环境的降级方案（隐藏 textarea + execCommand）
 */
async function copyTextWithFallback(text: string): Promise<boolean> {
  if (!text) return false;
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof window !== 'undefined' &&
    window.isSecureContext
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 降级到 execCommand
    }
  }

  if (typeof document === 'undefined') return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.readOnly = true;
  textarea.setAttribute('inputmode', 'none');
  textarea.setAttribute('aria-hidden', 'true');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);

  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}

function toStoredRagCitation(
  result: RetrievalResult,
  docTitleMap: Map<string, string>
): StoredRagCitation {
  return {
    chunkId: result.chunk.id,
    docId: result.chunk.docId,
    docTitle: docTitleMap.get(result.chunk.docId) ?? result.chunk.sourceFile,
    sourceFile: result.chunk.sourceFile,
    chunkTitle: result.chunk.title,
    year: result.chunk.year,
    score: result.score,
    breakdown: {
      lexicalScore: result.breakdown.lexicalScore,
      mathScore: result.breakdown.mathScore,
      tagScore: result.breakdown.tagScore
    },
    hintSummary: result.chunk.hintSummary,
    matchedOperators: result.matchedOperators,
    matchedTags: result.matchedTags,
    matchedTerms: result.matchedTerms
  };
}

/**
 * 为当前对话轮次解析本地真题库 RAG 命中结果：
 * - 首轮题干优先检索，确保多轮短追问或点击逃生按钮时延续同一题干的真题上下文，不丢失溯源与 relatedExamTitle
 * - 若首轮为无关短句未达 minScore，则尝试检索当前最新用户文本（仍受防误命中阈值保护）
 */
async function resolveRagCitationsForTurn(params: {
  enableRag: boolean;
  subject: SubjectType;
  historySnapshot: StoredChatMessage[];
  existingRagContext?: StoredRagCitation[];
  boundRagDocIds?: string[];
}): Promise<{ citations: StoredRagCitation[]; relatedExamTitle?: string }> {
  const {
    enableRag,
    subject,
    historySnapshot,
    existingRagContext,
    boundRagDocIds
  } = params;
  if (!enableRag) {
    return { citations: [] };
  }

  const docs = await loadExamDocumentsAsync();
  const enabledDocIds = new Set(docs.filter((d) => d.enabled).map((d) => d.id));
  if (enabledDocIds.size === 0) {
    return { citations: [] };
  }

  const docTitleMap = new Map<string, string>(docs.map((d) => [d.id, d.title]));
  const enabledChunks = getAllExamChunks(docs, { onlyEnabled: true, subject });
  if (enabledChunks.length === 0) {
    return { citations: [] };
  }

  const activeBoundIds = (boundRagDocIds ?? []).filter((id) =>
    enabledDocIds.has(id)
  );
  const boundDocIdSet =
    activeBoundIds.length > 0 ? new Set(activeBoundIds) : null;

  const userTextMessages = historySnapshot
    .filter((msg) => msg.role === 'user' && msg.text.trim().length > 0)
    .map((msg) => msg.text.trim());

  const firstUserText = userTextMessages[0] ?? '';
  const latestUserText = userTextMessages[userTextMessages.length - 1] ?? '';

  const runSearch = (query: string): RetrievalResult[] => {
    if (!query) return [];
    if (boundDocIdSet) {
      const boundHits = retrieveExamChunks(query, enabledChunks, {
        subject,
        topK: 2,
        minScore: DEFAULT_MIN_SCORE,
        enabledDocIds: activeBoundIds
      }).map((hit) => ({
        ...hit,
        score: Number(Math.min(1, hit.score * 1.1).toFixed(4))
      }));
      if (boundHits.length > 0) {
        return boundHits;
      }
    }
    return retrieveExamChunks(query, enabledChunks, {
      subject,
      topK: 2,
      minScore: DEFAULT_MIN_SCORE
    });
  };

  let rawHits = runSearch(firstUserText);

  if (rawHits.length === 0 && latestUserText && latestUserText !== firstUserText) {
    rawHits = runSearch(latestUserText);
  }

  let citations = rawHits.map((hit) => toStoredRagCitation(hit, docTitleMap));

  if (citations.length === 0 && existingRagContext && existingRagContext.length > 0) {
    citations = existingRagContext.filter((item) => enabledDocIds.has(item.docId));
  }

  return {
    citations,
    relatedExamTitle: citations[0]
      ? formatRelatedExamTitle(citations[0])
      : undefined
  };
}

function getSessionRelatedExamTitle(
  session: ChatSession,
  preferredMsg?: StoredChatMessage
): string | undefined {
  if (preferredMsg?.ragCitations?.[0]) {
    return formatRelatedExamTitle(preferredMsg.ragCitations[0]);
  }
  if (session.relatedExamTitle?.trim()) {
    return session.relatedExamTitle.trim();
  }
  if (session.ragContext?.[0]) {
    return formatRelatedExamTitle(session.ragContext[0]);
  }
  for (let i = session.messages.length - 1; i >= 0; i -= 1) {
    const candidate = session.messages[i].ragCitations?.[0];
    if (candidate) {
      return formatRelatedExamTitle(candidate);
    }
  }
  return undefined;
}

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  sessions,
  activeSessionId,
  isHydrated,
  storageWarning,
  onDismissStorageWarning,
  setSessions,
  setActiveSessionId,
  onCreateSession,
  onSelectSession,
  onRenameSession,
  onUpdateSessionSubject,
  onDeleteSession,
  subjects: subjectsProp,
  controlRef,
  onSendingSessionChange,
  onExamSetsMutated,
  settings,
  onOpenSettings,
  enabledGems = [],
  activeGem = null,
  onSelectGem,
  onOpenPluginManager,
  onOpenStudio,
  extraSymbolGroups = [],
  quickCommands = [],
  enabledWidgets = [],
  flashcardEnabled = false,
  searchConfig = DEFAULT_SEARCH_CONFIG,
  memoryInjectionEnabled = true,
  onChangeSearchConfig,
  onNavigateTab,
  onStorageMutated,
  onPluginsChanged,
  pendingSessionJump,
  onConsumePendingSessionJump,
  pendingExamProblem,
  onConsumePendingProblem,
  pendingExamQuestion,
  onConsumePendingExamQuestion,
  onBackToExamSet,
  onOpenPdfInCropWorkbench,
  onControlReady,
  onHandOffToAgent,
  storageRevision = 0,
  isVisible = true
}) => {
  const isVisibleRef = useRef(isVisible);
  isVisibleRef.current = isVisible;
  const prevVisibleRef = useRef(isVisible);
  const [tutorMode, setTutorMode] = useState<TutorGuidanceMode>(() =>
    loadTutorGuidanceMode()
  );

  useEffect(() => {
    const onTutorModeSync = (ev: Event) => {
      const detail = (ev as CustomEvent<TutorGuidanceMode>).detail;
      if (detail) {
        setTutorMode(detail);
      } else {
        setTutorMode(loadTutorGuidanceMode());
      }
    };
    window.addEventListener(TUTOR_GUIDANCE_MODE_EVENT, onTutorModeSync);
    return () =>
      window.removeEventListener(TUTOR_GUIDANCE_MODE_EVENT, onTutorModeSync);
  }, []);

  const handleChangeTutorMode = useCallback(
    (nextMode: TutorGuidanceMode) => {
      setTutorMode(nextMode);
      saveTutorGuidanceMode(nextMode);
      onStorageMutated?.();
    },
    [onStorageMutated]
  );
  const [examContext, setExamContext] = useState<{
    examSet: ExamSet;
    questions: QuestionItem[];
    currentQuestion: QuestionItem;
  } | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [lightboxState, setLightboxState] = useState<{
    src: string | null;
    assetId?: string | null;
  }>({ src: null, assetId: null });

  const [inputText, setInputText] = useState('');
  const [pendingImage, setPendingImage] = useState<CompressedImageData | null>(null);
  const [pendingPdfHint, setPendingPdfHint] = useState<File | null>(null);
  const [isCompressingImage, setIsCompressingImage] = useState(false);
  const [composerNotice, setComposerNotice] = useState<string | null>(null);
  const [isDragOverComposer, setIsDragOverComposer] = useState(false);
  const [streamReasoningOpen, setStreamReasoningOpen] = useState(false);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState('');

  const [sendingSessionId, setSendingSessionId] = useState<string | null>(null);
  const [requestKind, setRequestKind] = useState<
    'chat' | 'quiz' | 'remedial' | null
  >(null);
  const [streamingDraft, setStreamingDraft] =
    useState<StreamingDraftState | null>(null);
  const [errorState, setErrorState] = useState<ScopedErrorState | null>(null);
  const [failedRemedial, setFailedRemedial] =
    useState<FailedRemedialContext | null>(null);
  const [toastNotice, setToastNotice] = useState<ToastNoticeState | null>(null);
  const [compactedNotice, setCompactedNotice] = useState<{
    sessionId: string;
    coveredCount: number;
  } | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [flashcardDraft, setFlashcardDraft] = useState<{
    subject: SubjectType;
    front: string;
    back: string;
    tags: string[];
    sourceSessionId: string;
    sourceSessionTitle: string;
    sourceMessageId?: string;
  } | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [gemMenuOpen, setGemMenuOpen] = useState(false);
  const [firstImageScrolledOut, setFirstImageScrolledOut] = useState(false);
  const [expandedRagMsgIds, setExpandedRagMsgIds] = useState<
    Record<string, boolean>
  >({});
  const [symbolBarOpen, setSymbolBarOpen] = useState<boolean>(false);
  const [katexPreviewCollapsed, setKatexPreviewCollapsed] = useState<boolean>(false);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [slashSelectedIndex, setSlashSelectedIndex] = useState(0);
  const [activeCanvas, setActiveCanvas] = useState<CanvasArtifactMeta | null>(null);
  const [canvasFullscreen, setCanvasFullscreen] = useState(false);
  const subjects = useMemo(
    () => subjectsProp ?? loadSubjects(),
    [subjectsProp]
  );

  const requestAbortRef = useRef<AbortController | null>(null);
  const titleNamingControllersRef = useRef<Set<AbortController>>(new Set());
  const abortReasonRef = useRef<AbortReason | null>(null);
  const streamingDraftRef = useRef<StreamingDraftState | null>(null);
  const streamingRafRef = useRef<number | null>(null);
  const lockedQuizSessionsRef = useRef<Set<string>>(new Set());
  const consumedProblemIdRef = useRef<string | null>(null);
  const consumedQuestionLaunchIdRef = useRef<string | null>(null);
  const consumedSessionJumpNonceRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const shouldAutoScrollRef = useRef(true);
  const isProgrammaticScrollRef = useRef(false);
  const programmaticScrollTimerRef = useRef<number | null>(null);
  const lastScrollTopRef = useRef(0);
  const touchStartYRef = useRef<number | null>(null);
  const quizCardRef = useRef<HTMLDivElement | null>(null);
  const isComposingRef = useRef(false);
  const pendingSymbolTemplateRef = useRef<MathSymbolTemplate | null>(null);
  const sendingSessionIdRef = useRef<string | null>(null);
  const prevActiveSessionIdRef = useRef<string>(activeSessionId);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const handleImageFileRef = useRef<
    ((file: File, source?: 'upload' | 'paste' | 'drop') => Promise<void>) | null
  >(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const firstImageMsgWrapperRef = useRef<HTMLDivElement | null>(null);
  const headerMenuRef = useRef<HTMLDivElement | null>(null);
  const gemMenuRef = useRef<HTMLDivElement | null>(null);
  const dragCounterRef = useRef(0);

  const showToast = useCallback(
    (text: string, tone: 'emerald' | 'amber' = 'emerald') => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      setToastNotice({ text, tone });
      toastTimerRef.current = window.setTimeout(() => {
        setToastNotice(null);
        toastTimerRef.current = null;
      }, 3800);
    },
    []
  );

  const activeSession = useMemo(() => {
    if (sessions.length === 0) return null;
    return sessions.find((s) => s.id === activeSessionId) ?? sessions[0];
  }, [sessions, activeSessionId]);

  const firstQuestionImageTarget = useMemo(() => {
    if (examContext?.currentQuestion.assetId) {
      return {
        assetId: examContext.currentQuestion.assetId,
        src: null as string | null
      };
    }
    const firstUserImgMsg = activeSession?.messages.find(
      (m) => m.role === 'user' && Boolean(m.assetId || m.imageDataUrl)
    );
    if (!firstUserImgMsg) return null;
    return {
      assetId: firstUserImgMsg.assetId ?? null,
      src: firstUserImgMsg.imageDataUrl ?? null
    };
  }, [activeSession?.messages, examContext?.currentQuestion.assetId]);

  const firstImageMsgId = useMemo(() => {
    return (
      activeSession?.messages.find(
        (m) => m.role === 'user' && Boolean(m.assetId || m.imageDataUrl)
      )?.id ?? null
    );
  }, [activeSession?.messages]);

  useEffect(() => {
    if (!headerMenuOpen && !gemMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (
        headerMenuOpen &&
        headerMenuRef.current &&
        !headerMenuRef.current.contains(e.target as Node)
      ) {
        setHeaderMenuOpen(false);
      }
      if (
        gemMenuOpen &&
        gemMenuRef.current &&
        !gemMenuRef.current.contains(e.target as Node)
      ) {
        setGemMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [gemMenuOpen, headerMenuOpen]);

  // 监测首条带题图的用户消息是否滚出内部滚动容器顶部，用于精准控制页眉「查看题图」显示
  useEffect(() => {
    setFirstImageScrolledOut(false);
    if (!firstImageMsgId || !activeSession || activeSession.messages.length === 0) {
      return;
    }
    const el = firstImageMsgWrapperRef.current;
    const scroller = messagesScrollRef.current;
    if (!el || !scroller || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        const scrollerTop = scroller.getBoundingClientRect().top;
        const scrolledPastTop =
          !entry.isIntersecting && entry.boundingClientRect.bottom < scrollerTop + 16;
        setFirstImageScrolledOut(scrolledPastTop);
      },
      {
        root: scroller,
        rootMargin: '0px',
        threshold: 0
      }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeSession?.id, activeSession?.messages.length, firstImageMsgId]);

  // 当当前会话绑定了 examSetId / questionId 时，从 Dexie 加载试卷上下文与题目列表
  useEffect(() => {
    if (!isHydrated || !activeSession?.examSetId || !activeSession?.questionId) {
      setExamContext(null);
      return;
    }

    const boundSetId = activeSession.examSetId;
    const boundQuestionId = activeSession.questionId;
    let cancelled = false;

    void Promise.all([
      getExamSet(boundSetId),
      listQuestionsByExamSet(boundSetId)
    ]).then(([examSet, questions]) => {
      if (cancelled) return;
      if (!examSet) {
        setExamContext(null);
        return;
      }
      const currentQuestion =
        questions.find((q) => q.id === boundQuestionId) ?? null;
      if (!currentQuestion) {
        setExamContext(null);
        return;
      }
      setExamContext({ examSet, questions, currentQuestion });
    });

    return () => {
      cancelled = true;
    };
  }, [
    isHydrated,
    activeSession?.examSetId,
    activeSession?.questionId,
    storageRevision
  ]);

  useEffect(() => {
    if (prevActiveSessionIdRef.current !== activeSessionId) {
      prevActiveSessionIdRef.current = activeSessionId;
      setPendingImage(null);
      setComposerNotice(null);
      setActiveCanvas(null);
      setCanvasFullscreen(false);
      setEditingMsgId(null);
      setEditingDraft('');
      setIsDragOverComposer(false);
      dragCounterRef.current = 0;
    }
  }, [activeSessionId]);

  useEffect(() => {
    sendingSessionIdRef.current = sendingSessionId;
    onSendingSessionChange?.(sendingSessionId);
  }, [sendingSessionId, onSendingSessionChange]);

  useEffect(() => {
    return () => {
      onSendingSessionChange?.(null);
    };
  }, [onSendingSessionChange]);

  const clearStreamingDraft = useCallback(() => {
    if (streamingRafRef.current !== null) {
      window.cancelAnimationFrame(streamingRafRef.current);
      streamingRafRef.current = null;
    }
    streamingDraftRef.current = null;
    setStreamingDraft(null);
  }, []);

  const scheduleStreamingDraftFlush = useCallback(() => {
    if (streamingRafRef.current !== null) return;
    streamingRafRef.current = window.requestAnimationFrame(() => {
      streamingRafRef.current = null;
      const latest = streamingDraftRef.current;
      setStreamingDraft(latest ? { ...latest } : null);
    });
  }, []);

  const commitStoppedPartialDraft = useCallback(
    (
      draft: StreamingDraftState | null,
      interrupted: 'stopped' | 'network' | 'timeout' = 'stopped',
      interruptedMessage?: string
    ) => {
      if (!draft) return;
      const cleanPartial = stripReadyForQuizTag(
        sanitizeStreamingAssistantText(draft.rawText)
      ).cleanContent.trim();
      const cleanReasoning = draft.reasoningText?.trim() || undefined;
      if (!cleanPartial && !cleanReasoning) {
        return;
      }

      const stoppedMsg: StoredChatMessage = {
        id: draft.id,
        role: 'assistant',
        text: cleanPartial || '（思考尚未完成即中断，可点击下方继续生成）',
        reasoning: cleanReasoning,
        gemName: draft.gemName || activeGem?.name || undefined,
        stopped: true,
        interrupted,
        interruptedMessage,
        isDemo: draft.isDemo ? true : undefined,
        isRemedial: draft.isRemedial ? true : undefined,
        ragCitations:
          draft.ragCitations && draft.ragCitations.length > 0
            ? draft.ragCitations
            : undefined,
        toolTrace:
          draft.toolTrace && draft.toolTrace.length > 0
            ? draft.toolTrace
            : undefined,
        createdAt: new Date().toISOString()
      };

      setSessions((prev) =>
        prev.map((session) =>
          session.id === draft.sessionId
            ? {
                ...session,
                messages: [...session.messages, stoppedMsg],
                ragContext:
                  draft.ragCitations && draft.ragCitations.length > 0
                    ? draft.ragCitations
                    : session.ragContext,
                relatedExamTitle:
                  draft.relatedExamTitle ?? session.relatedExamTitle,
                updatedAt: stoppedMsg.createdAt
              }
            : session
        )
      );
    },
    []
  );

  const abortActiveRequest = useCallback(
    (reason: AbortReason) => {
      const controller = requestAbortRef.current;
      if (!controller) return;

      abortReasonRef.current = reason;
      requestAbortRef.current = null;
      setSendingSessionId(null);
      setRequestKind(null);

      const draftSnapshot = streamingDraftRef.current;
      clearStreamingDraft();

      if (reason === 'user_stop' || reason === 'session_switch') {
        commitStoppedPartialDraft(draftSnapshot);
      }

      if (
        (reason === 'session_switch' || reason === 'user_stop') &&
        requestKind === 'quiz' &&
        sendingSessionId
      ) {
        const targetId = sendingSessionId;
        setSessions((prev) =>
          prev.map((session) =>
            session.id === targetId && session.quizState?.status === 'loading'
              ? { ...session, quizState: undefined }
              : session
          )
        );
      }

      controller.abort();
    },
    [clearStreamingDraft, commitStoppedPartialDraft, requestKind, sendingSessionId]
  );

  useEffect(() => {
    if (!controlRef) return;
    controlRef.current = {
      abortActiveRequest: (reason) => {
        abortActiveRequest(reason);
      },
      getSendingSessionId: () => sendingSessionIdRef.current,
      clearDeletedSessionState: (deletedId: string) => {
        clearCompactionCache(deletedId);
        lockedQuizSessionsRef.current.delete(deletedId);
        setErrorState((prev) => (prev?.sessionId === deletedId ? null : prev));
        setFailedRemedial((prev) => (prev?.sessionId === deletedId ? null : prev));
      },
      focusComposer: () => {
        focusElementIfDesktop(textareaRef.current, { preventScroll: true });
      },
      openFormulaKeyboard: () => {
        setSymbolBarOpen(true);
      },
      attachImageFile: (file: File) => {
        void handleImageFileRef.current?.(file, 'upload');
      },
      closeCanvasSplitPane: () => {
        setActiveCanvas(null);
        setCanvasFullscreen(false);
      }
    };
    onControlReady?.();
    return () => {
      controlRef.current = null;
    };
  }, [abortActiveRequest, controlRef, onControlReady]);

  // 组件卸载时中止进行中的异步请求与提示定时器，防止内存泄漏与状态串台
  useEffect(() => {
    return () => {
      abortReasonRef.current = 'unmount';
      requestAbortRef.current?.abort();
      requestAbortRef.current = null;
      titleNamingControllersRef.current.forEach((ctrl) => ctrl.abort());
      titleNamingControllersRef.current.clear();
      if (streamingRafRef.current !== null) {
        window.cancelAnimationFrame(streamingRafRef.current);
        streamingRafRef.current = null;
      }
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      if (programmaticScrollTimerRef.current !== null) {
        window.clearTimeout(programmaticScrollTimerRef.current);
        programmaticScrollTimerRef.current = null;
      }
    };
  }, []);

  const scrollPageToBottom = useCallback((behavior: ScrollBehavior) => {
    if (typeof window === 'undefined') return;
    const scroller = messagesScrollRef.current;
    if (!scroller) return;
    isProgrammaticScrollRef.current = true;
    if (programmaticScrollTimerRef.current !== null) {
      window.clearTimeout(programmaticScrollTimerRef.current);
    }
    scroller.scrollTo({ top: scroller.scrollHeight, behavior });
    programmaticScrollTimerRef.current = window.setTimeout(
      () => {
        isProgrammaticScrollRef.current = false;
        programmaticScrollTimerRef.current = null;
      },
      behavior === 'smooth' ? 350 : 60
    );
  }, []);

  // 监听圆角画布内部消息容器的滚动与触控手势：只要用户上滑看题即刻停止自动跟随，贴近底部再恢复
  const hasActiveSession = Boolean(activeSession);
  useEffect(() => {
    if (typeof window === 'undefined' || !isHydrated || !hasActiveSession) return;
    const scroller = messagesScrollRef.current;
    if (!scroller) return;

    lastScrollTopRef.current = scroller.scrollTop;

    const handleWheel = (event: WheelEvent) => {
      if (event.deltaY < -2) {
        shouldAutoScrollRef.current = false;
      }
    };

    const handleTouchStart = (event: TouchEvent) => {
      touchStartYRef.current = event.touches[0]?.clientY ?? null;
    };

    const handleTouchMove = (event: TouchEvent) => {
      if (touchStartYRef.current === null) return;
      const currentY = event.touches[0]?.clientY ?? touchStartYRef.current;
      // 手指向下拖动即向上回看历史消息
      if (currentY - touchStartYRef.current > 8) {
        shouldAutoScrollRef.current = false;
      }
    };

    const handleTouchEnd = () => {
      touchStartYRef.current = null;
    };

    const handleScroll = () => {
      if (!isVisibleRef.current || scroller.clientHeight === 0) return;
      const currentTop = scroller.scrollTop;
      const distFromBottom =
        scroller.scrollHeight - (currentTop + scroller.clientHeight);

      if (!isProgrammaticScrollRef.current && currentTop < lastScrollTopRef.current - 6) {
        shouldAutoScrollRef.current = false;
      }

      if (distFromBottom <= 80) {
        shouldAutoScrollRef.current = true;
        setShowScrollToBottom(false);
      } else if (distFromBottom > 140) {
        setShowScrollToBottom(true);
      }

      lastScrollTopRef.current = currentTop;
    };

    scroller.addEventListener('wheel', handleWheel, { passive: true });
    scroller.addEventListener('touchstart', handleTouchStart, { passive: true });
    scroller.addEventListener('touchmove', handleTouchMove, { passive: true });
    scroller.addEventListener('touchend', handleTouchEnd, { passive: true });
    scroller.addEventListener('scroll', handleScroll, { passive: true });

    return () => {
      scroller.removeEventListener('wheel', handleWheel);
      scroller.removeEventListener('touchstart', handleTouchStart);
      scroller.removeEventListener('touchmove', handleTouchMove);
      scroller.removeEventListener('touchend', handleTouchEnd);
      scroller.removeEventListener('scroll', handleScroll);
    };
  }, [isHydrated, hasActiveSession]);

  // 切换会话时重置跟随状态并定位至底部
  useEffect(() => {
    if (!activeSession) return;
    shouldAutoScrollRef.current = true;
    setShowScrollToBottom(false);
    const rafId = window.requestAnimationFrame(() => {
      scrollPageToBottom('auto');
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [activeSession?.id, scrollPageToBottom]);

  // 智能自动跟随：仅当用户位于底部附近且当前对话 Tab 可见时才跟随滚动，流式输出使用 auto 避免高频 smooth 抢屏
  useEffect(() => {
    if (!activeSession || !isVisible) return;
    if (activeSession.messages.length === 0 && !streamingDraft) {
      setShowScrollToBottom(false);
      return;
    }

    if (shouldAutoScrollRef.current) {
      const isActiveStream =
        Boolean(streamingDraft) && streamingDraft?.sessionId === activeSession.id;
      scrollPageToBottom(isActiveStream ? 'auto' : 'smooth');
      return;
    }

    const scroller = messagesScrollRef.current;
    if (!scroller) return;
    const distFromBottom =
      scroller.scrollHeight - (scroller.scrollTop + scroller.clientHeight);
    if (distFromBottom > 140) {
      setShowScrollToBottom(true);
    }
  }, [
    activeSession?.id,
    activeSession?.messages.length,
    activeSession?.quizState?.status,
    activeSession?.quizState?.selectedOption,
    streamingDraft,
    isVisible,
    scrollPageToBottom
  ]);

  // Tab 隐藏/恢复可见时：切离收起瞬态浮层与 MathLive 虚拟键盘，切回恢复滚底/滚动位置与输入框高度
  useEffect(() => {
    const wasVisible = prevVisibleRef.current;
    prevVisibleRef.current = isVisible;

    if (!isVisible) {
      setSymbolBarOpen(false);
      setHeaderMenuOpen(false);
      setGemMenuOpen(false);
      setLightboxState({ src: null, assetId: null });
      setEditingMsgId(null);
      setEditingDraft('');
      setIsDragOverComposer(false);
      dragCounterRef.current = 0;
      if (typeof window !== 'undefined') {
        const vk = (
          window as unknown as { mathVirtualKeyboard?: { hide?: () => void } }
        ).mathVirtualKeyboard;
        vk?.hide?.();
      }
      if (typeof document !== 'undefined') {
        document.documentElement.style.setProperty('--math-vk-height', '0px');
      }
      return;
    }

    if (!wasVisible && isVisible) {
      const rafId = window.requestAnimationFrame(() => {
        const scroller = messagesScrollRef.current;
        if (scroller) {
          if (shouldAutoScrollRef.current) {
            scrollPageToBottom('auto');
          } else {
            isProgrammaticScrollRef.current = true;
            if (programmaticScrollTimerRef.current !== null) {
              window.clearTimeout(programmaticScrollTimerRef.current);
            }
            scroller.scrollTop = lastScrollTopRef.current;
            programmaticScrollTimerRef.current = window.setTimeout(() => {
              isProgrammaticScrollRef.current = false;
              programmaticScrollTimerRef.current = null;
            }, 60);
            const distFromBottom =
              scroller.scrollHeight - (scroller.scrollTop + scroller.clientHeight);
            setShowScrollToBottom(distFromBottom > 140);
          }
        }
        const el = textareaRef.current;
        if (el) {
          el.style.height = 'auto';
          el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
        }
      });
      return () => window.cancelAnimationFrame(rafId);
    }
  }, [isVisible, scrollPageToBottom]);

  const handleScrollToBottomClick = useCallback(() => {
    shouldAutoScrollRef.current = true;
    setShowScrollToBottom(false);
    scrollPageToBottom('smooth');
  }, [scrollPageToBottom]);

  // 自动伸缩输入文本框高度（单行起跳，至约 180px 后内部滚动）
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [inputText]);

  const demoMode = settings.modelConfig.demoMode;
  const isSendingAny = sendingSessionId !== null;
  const isActiveSessionSending = Boolean(
    activeSession && sendingSessionId === activeSession.id
  );
  const activeStreamingDraft =
    activeSession && streamingDraft && streamingDraft.sessionId === activeSession.id
      ? streamingDraft
      : null;
  const showStopButton =
    isActiveSessionSending &&
    (requestKind === 'chat' || requestKind === 'remedial');
  const activeError =
    activeSession && errorState && errorState.sessionId === activeSession.id
      ? errorState
      : null;
  const hasAssistantReply = Boolean(
    activeSession?.messages.some((msg) => msg.role === 'assistant')
  );
  const activeQuizState = activeSession?.quizState;
  const reviewSummary = useMemo(
    () =>
      activeSession
        ? buildPostSolveReviewSummary({
            session: activeSession,
            examContext: examContext
              ? {
                  examSet: examContext.examSet,
                  currentQuestion: examContext.currentQuestion
                }
              : null
          })
        : null,
    [activeSession, examContext]
  );
  const isQuizGeneratingForActive =
    isActiveSessionSending && requestKind === 'quiz';
  const escapeButtonsDisabled =
    !activeSession ||
    activeSession.messages.length === 0 ||
    isSendingAny ||
    isCompressingImage;
  const canSend =
    Boolean(activeSession) &&
    (inputText.trim().length > 0 || Boolean(pendingImage)) &&
    !isSendingAny &&
    !isCompressingImage;

  const scrollToQuizCard = useCallback(() => {
    window.requestAnimationFrame(() => {
      quizCardRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'center'
      });
    });
  }, []);

  const composerFormulaPreview = useMemo(() => {
    if (symbolBarOpen) return null;
    return tokenizeComposerFormulaPreview(inputText);
  }, [inputText, symbolBarOpen]);

  useEffect(() => {
    if (!inputText.trim() || (!symbolBarOpen && !composerFormulaPreview)) {
      setKatexPreviewCollapsed(false);
    }
  }, [composerFormulaPreview, inputText, symbolBarOpen]);

  const requestStage2SessionTitle = useCallback(
    async (
      targetSessionId: string,
      namingCtx: Stage2TitleNamingContext,
      assistantReplyText: string
    ) => {
      if (settings.modelConfig.demoMode) return;
      const ctrl = new AbortController();
      titleNamingControllersRef.current.add(ctrl);
      try {
        const userSummary = namingCtx.firstUserText
          ? namingCtx.firstUserText.slice(0, 220)
          : namingCtx.hasImage
            ? '用户上传了一张数理题目截图（无文字说明）'
            : '用户发起了数理学习对话';
        const replySnippet = stripReadyForQuizTag(assistantReplyText)
          .cleanContent.replace(/\s+/g, ' ')
          .slice(0, 320);

        const response = await sendChatCompletion(
          settings.modelConfig,
          [
            {
              role: 'system',
              content:
                '你是对话标题提炼助手。请根据首轮用户提问和助手回复，提炼一个 6 到 12 个汉字的简洁中文主题标题。要求：直接输出标题本身，不要包含引号、书名号、句号、思考过程或“标题：”前缀。'
            },
            {
              role: 'user',
              content: `首轮用户消息：${userSummary}\n助手回复摘要：${replySnippet}`
            }
          ],
          {
            maxTokens: 30,
            temperature: 0.2,
            reasoningEffort: null,
            timeoutMs: 12_000,
            signal: ctrl.signal
          }
        );

        if (ctrl.signal.aborted) return;
        const refinedTitle = sanitizeRefinedSessionTitle(response.content);
        if (!refinedTitle || refinedTitle === namingCtx.stage1Title) return;

        // 仅当会话标题仍等于阶段一标题时写回，防止覆盖用户在首轮期间的手动重命名
        setSessions((prev) =>
          prev.map((session) =>
            session.id === targetSessionId && session.title === namingCtx.stage1Title
              ? { ...session, title: refinedTitle }
              : session
          )
        );
      } catch {
        // 静默失败，保留阶段一标题，不影响主对话流
      } finally {
        titleNamingControllersRef.current.delete(ctrl);
      }
    },
    [setSessions, settings.modelConfig]
  );

  const executeAssistantRequest = useCallback(
    async (
      targetSessionId: string,
      subject: SubjectType,
      historySnapshot: StoredChatMessage[],
      existingRagContext?: StoredRagCitation[],
      forceAgentDemo?: boolean,
      stage2NamingCtx?: Stage2TitleNamingContext
    ) => {
      if (requestAbortRef.current) {
        return;
      }

      const controller = new AbortController();
      requestAbortRef.current = controller;
      abortReasonRef.current = null;
      setSendingSessionId(targetSessionId);
      setRequestKind('chat');
      setErrorState((prev) => (prev?.sessionId === targetSessionId ? null : prev));
      setFailedRemedial((prev) =>
        prev?.sessionId === targetSessionId ? null : prev
      );

      const ragOutcome = await resolveRagCitationsForTurn({
        enableRag: settings.enableRag,
        subject,
        historySnapshot,
        existingRagContext,
        boundRagDocIds: activeGem?.config.boundRagDocIds
      });
      if (controller.signal.aborted) {
        if (requestAbortRef.current === controller) {
          requestAbortRef.current = null;
          abortReasonRef.current = null;
          setSendingSessionId(null);
          setRequestKind(null);
        }
        return;
      }
      const activeCitations = ragOutcome.citations;
      const draftId = generateChatId('msg');

      // 请求发出前即刻挂载流式占位气泡与 RAG 溯源条，流式过程仅修改内存态不频繁写 localStorage
      const initialDraft: StreamingDraftState = {
        id: draftId,
        sessionId: targetSessionId,
        rawText: '',
        gemName: activeGem?.name,
        isDemo: settings.modelConfig.demoMode,
        ragCitations: activeCitations.length > 0 ? activeCitations : undefined,
        relatedExamTitle: ragOutcome.relatedExamTitle
      };
      streamingDraftRef.current = initialDraft;
      setStreamingDraft(initialDraft);

      const handleStreamDelta = (_delta: string, accumulated: string) => {
        if (controller.signal.aborted) return;
        if (streamingDraftRef.current?.id !== draftId) return;
        streamingDraftRef.current = {
          ...streamingDraftRef.current,
          rawText: accumulated
        };
        scheduleStreamingDraftFlush();
      };

      const handleReasoningDelta = (_delta: string, accumulated: string) => {
        if (controller.signal.aborted) return;
        if (streamingDraftRef.current?.id !== draftId) return;
        streamingDraftRef.current = {
          ...streamingDraftRef.current,
          reasoningText: accumulated
        };
        scheduleStreamingDraftFlush();
      };

      const handleTraceUpdate = (nextTrace: AgentToolTraceEntry[]) => {
        if (controller.signal.aborted) return;
        if (streamingDraftRef.current?.id !== draftId) return;
        streamingDraftRef.current = {
          ...streamingDraftRef.current,
          toolTrace: nextTrace
        };
        scheduleStreamingDraftFlush();
      };

      try {
        const ragHints = activeCitations.map((item) => {
          const tagLabel =
            item.matchedTags.length > 0
              ? `考点：${item.matchedTags.join('、')}；`
              : '';
          return `【${item.docTitle} · ${item.chunkTitle}】${tagLabel}核心思路：${item.hintSummary}`;
        });

        let rawContent = '';
        let finalReasoning = '';
        let isDemoReply = false;
        let finalToolTrace: AgentToolTraceEntry[] = [];
        const latestUserMsg = [...historySnapshot]
          .reverse()
          .find((m) => m.role === 'user');
        const latestUserText = latestUserMsg?.text ?? '';
        const isUnlockFullSolutionTurn =
          latestUserMsg?.actionType === 'UNLOCK_FULL_SOLUTION';

        if (settings.modelConfig.demoMode) {
          const demoCompaction = await compactConversationHistory({
            sessionId: targetSessionId,
            messages: historySnapshot,
            quotaTier: searchConfig.quotaTier,
            modelConfig: settings.modelConfig,
            tools: searchConfig.agentToolsEnabled
              ? AGENT_TOOL_DEFINITIONS
              : undefined,
            signal: controller.signal
          });
          if (demoCompaction.compacted) {
            setCompactedNotice({
              sessionId: targetSessionId,
              coveredCount: demoCompaction.coveredCount
            });
          } else {
            setCompactedNotice((prev) =>
              prev?.sessionId === targetSessionId ? null : prev
            );
          }

          const demoMod = await import('./demoScript');
          const matchedScenario =
            searchConfig.agentToolsEnabled || forceAgentDemo
              ? demoMod.matchDemoAgentScenario(latestUserText)
              : null;
          if (matchedScenario) {
            const targetSessionObj = sessions.find((s) => s.id === targetSessionId);
            const demoAgentRes = await demoMod.runDemoAgentTurn({
              scenario: matchedScenario,
              sessionId: targetSessionId,
              sessionTitle: targetSessionObj?.title || SUBJECT_LABELS[subject].defaultTitle,
              subject,
              enableRag: settings.enableRag,
              flashcardEnabled,
              searchConfig,
              historyMessages: historySnapshot,
              signal: controller.signal,
              onTraceUpdate: handleTraceUpdate,
              onDelta: handleStreamDelta
            });
            rawContent = demoAgentRes.content;
            finalToolTrace = demoAgentRes.toolTrace;
            onStorageMutated?.();
          } else {
            rawContent = await demoMod.generateDemoSocraticReply({
              subject,
              toneConfig: settings.toneConfig,
              activeGemId: activeGem?.id,
              activeGemName: activeGem?.name,
              messages: demoCompaction.keptMessages,
              ragCitations: activeCitations,
              signal: controller.signal,
              onDelta: handleStreamDelta
            });
          }
          isDemoReply = true;
        } else {
          const targetSessionObj = sessions.find((s) => s.id === targetSessionId);
          const agentRes = await runAgentTurn({
            sessionId: targetSessionId,
            sessionTitle: targetSessionObj?.title || SUBJECT_LABELS[subject].defaultTitle,
            subject,
            historySnapshot,
            settings,
            searchConfig,
            activeGem: activeGem
              ? {
                  id: activeGem.id,
                  name: activeGem.name,
                  strategyPrompt: activeGem.config.strategyPrompt
                }
              : undefined,
            sessionKind: targetSessionObj?.sessionKind,
            boundRagDocIds: activeGem?.config.boundRagDocIds,
            ragHints,
            memoryInjectionEnabled,
            flashcardEnabled,
            tutorMode,
            signal: controller.signal,
            onDelta: handleStreamDelta,
            onReasoningDelta: handleReasoningDelta,
            onTraceUpdate: handleTraceUpdate,
            onCompacted: (info) => {
              setCompactedNotice({
                sessionId: targetSessionId,
                coveredCount: info.coveredCount
              });
            }
          });

          if (!agentRes.compacted) {
            setCompactedNotice((prev) =>
              prev?.sessionId === targetSessionId ? null : prev
            );
          }

          if (!agentRes.content.trim()) {
            throw new LlmServiceError(
              'INVALID_RESPONSE',
              '模型返回了空内容，请点击重试或检查模型配置。'
            );
          }

          rawContent = agentRes.content;
          finalReasoning =
            agentRes.reasoning ??
            (streamingDraftRef.current?.id === draftId
              ? streamingDraftRef.current.reasoningText ?? ''
              : '');
          finalToolTrace = agentRes.toolTrace;
          isDemoReply = Boolean(agentRes.isDemo);
          if (agentRes.toolsDegraded) {
            showToast(
              '当前模型接口不支持 Tool Calling，已自动降级为纯对话模式。',
              'amber'
            );
          }
          if (finalToolTrace.length > 0) {
            onStorageMutated?.();
          }
        }

        const draftSnapshot =
          streamingDraftRef.current?.id === draftId
            ? streamingDraftRef.current
            : null;
        if (streamingDraftRef.current?.id === draftId) {
          clearStreamingDraft();
        }

        if (controller.signal.aborted) {
          const reason = abortReasonRef.current;
          if (reason === 'user_stop' || reason === 'session_switch') {
            commitStoppedPartialDraft(draftSnapshot);
          }
          return;
        }

        const stripped = stripReadyForQuizTag(rawContent);
        const assistantMsg: StoredChatMessage = {
          id: draftId,
          role: 'assistant',
          text: stripped.cleanContent,
          reasoning: finalReasoning.trim() || undefined,
          gemName: activeGem?.name || undefined,
          readyForQuiz: stripped.readyForQuiz ? true : undefined,
          fullSolutionUnlocked: isUnlockFullSolutionTurn ? true : undefined,
          isDemo: isDemoReply ? true : undefined,
          ragCitations:
            activeCitations.length > 0 ? activeCitations : undefined,
          toolTrace: finalToolTrace.length > 0 ? finalToolTrace : undefined,
          createdAt: new Date().toISOString()
        };

        // 仅在流式结束时单次写入 sessions 触发 localStorage 落盘，严格锁定 targetSessionId 防串台
        setSessions((prev) =>
          prev.map((session) =>
            session.id === targetSessionId
              ? {
                  ...session,
                  messages: [...session.messages, assistantMsg],
                  ragContext:
                    activeCitations.length > 0
                      ? activeCitations
                      : session.ragContext,
                  relatedExamTitle:
                    ragOutcome.relatedExamTitle ?? session.relatedExamTitle,
                  updatedAt: assistantMsg.createdAt
                }
              : session
          )
        );

        if (
          stage2NamingCtx &&
          !settings.modelConfig.demoMode &&
          !isDemoReply &&
          stripped.cleanContent.trim().length > 0
        ) {
          void requestStage2SessionTitle(
            targetSessionId,
            stage2NamingCtx,
            stripped.cleanContent
          );
        }
      } catch (error) {
        const draftSnapshot =
          streamingDraftRef.current?.id === draftId
            ? streamingDraftRef.current
            : null;
        if (streamingDraftRef.current?.id === draftId) {
          clearStreamingDraft();
        }

        if (
          controller.signal.aborted ||
          (error instanceof LlmServiceError && error.code === 'ABORTED')
        ) {
          const reason = abortReasonRef.current;
          if (reason === 'user_stop' || reason === 'session_switch') {
            commitStoppedPartialDraft(draftSnapshot, 'stopped');
          }
          return;
        }

        // 手机端切后台 / 弱网断流保底：只要已经输出了半截内容或推理，保留落盘不覆盖
        const hasPartialOutput = Boolean(
          draftSnapshot &&
            (draftSnapshot.rawText.trim().length > 0 ||
              (draftSnapshot.reasoningText &&
                draftSnapshot.reasoningText.trim().length > 0))
        );
        if (hasPartialOutput && draftSnapshot) {
          const isTimeout =
            error instanceof LlmServiceError && error.code === 'TIMEOUT';
          commitStoppedPartialDraft(
            draftSnapshot,
            isTimeout ? 'timeout' : 'network',
            isTimeout
              ? '响应超时，已保留当前输出内容，可点击「继续生成」续写。'
              : '网络中断或连接断开，已保留当前输出内容，可点击「继续生成」续写。'
          );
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
          abortReasonRef.current = null;
          setSendingSessionId(null);
          setRequestKind(null);
        }
      }
    },
    [
      activeGem,
      clearStreamingDraft,
      commitStoppedPartialDraft,
      flashcardEnabled,
      memoryInjectionEnabled,
      onStorageMutated,
      requestStage2SessionTitle,
      scheduleStreamingDraftFlush,
      searchConfig,
      sessions,
      settings,
      showToast
    ]
  );

  // 响应真题库「去解题」一键跳转：必须等待 isHydrated 完成，避免被首次水合状态覆盖
  useEffect(() => {
    if (!isHydrated || !pendingExamProblem) return;
    if (consumedProblemIdRef.current === pendingExamProblem.id) {
      return;
    }

    consumedProblemIdRef.current = pendingExamProblem.id;
    onConsumePendingProblem?.();

    const cleanQuestion = pendingExamProblem.questionText.trim();
    const created = createChatSession({
      subject: pendingExamProblem.subject,
      subjectId: pendingExamProblem.subjectId,
      title: pendingExamProblem.title,
      sessionKind: pendingExamProblem.sessionKind
    });

    if (pendingExamProblem.prefillOnly) {
      if (requestAbortRef.current) {
        abortActiveRequest('session_switch');
      }
      setSessions((prev) => [created, ...prev]);
      setActiveSessionId(created.id);
      setActiveCanvas(null);
      setCanvasFullscreen(false);
      setInputText(cleanQuestion);
      setPendingImage(null);
      setComposerNotice('已进入创造模式会话，可补充需求后发送。');
      window.requestAnimationFrame(() => {
        focusElementIfDesktop(textareaRef.current, { preventScroll: true });
      });
      return;
    }

    if (!cleanQuestion) {
      setSessions((prev) => [created, ...prev]);
      setActiveSessionId(created.id);
      return;
    }

    if (requestAbortRef.current) {
      // 若另一会话正在流式输出，先同步中止并安全释放锁防串台，再切到新建真题会话
      abortActiveRequest('session_switch');
    }

    const userMsg: StoredChatMessage = {
      id: generateChatId('msg'),
      role: 'user',
      text: cleanQuestion,
      createdAt: new Date().toISOString()
    };

    const hydratedSession: ChatSession = {
      ...created,
      messages: [userMsg],
      updatedAt: userMsg.createdAt
    };

    setSessions((prev) => [hydratedSession, ...prev]);
    setActiveSessionId(hydratedSession.id);
    setInputText('');
    setPendingImage(null);
    setComposerNotice(null);

    void executeAssistantRequest(
      hydratedSession.id,
      hydratedSession.subject,
      [userMsg]
    );
  }, [
    abortActiveRequest,
    executeAssistantRequest,
    isHydrated,
    onConsumePendingProblem,
    pendingExamProblem
  ]);

  // 打开或断点续刷某套试卷中的指定单题（复用现有 AbortController 防止切题串流）
  const openExamQuestion = useCallback(
    async (examSet: ExamSet, question: QuestionItem) => {
      if (requestAbortRef.current) {
        abortActiveRequest('session_switch');
      }

      setInputText('');
      setPendingImage(null);
      setComposerNotice(null);

      const existingSession = question.sessionId
        ? sessions.find((s) => s.id === question.sessionId)
        : undefined;

      if (existingSession) {
        setActiveSessionId(existingSession.id);
        return;
      }

      const created = createChatSession({
        subject: examSet.course,
        title: `${examSet.title} · ${question.label}`,
        examSetId: examSet.id,
        questionId: question.id
      });

      await updateQuestion(question.id, { sessionId: created.id });
      onExamSetsMutated?.();
      setSessions((prev) => [created, ...prev]);
      setActiveSessionId(created.id);
    },
    [abortActiveRequest, onExamSetsMutated, sessions]
  );

  // 响应整卷刷题「开始/继续刷这道题」跳转（等待 isHydrated 完成）
  useEffect(() => {
    if (!isHydrated || !pendingExamQuestion) return;
    if (consumedQuestionLaunchIdRef.current === pendingExamQuestion.launchId) {
      return;
    }

    consumedQuestionLaunchIdRef.current = pendingExamQuestion.launchId;
    onConsumePendingExamQuestion?.();

    void Promise.all([
      getExamSet(pendingExamQuestion.examSetId),
      getQuestion(pendingExamQuestion.questionId)
    ]).then(([examSet, question]) => {
      if (!examSet || !question) return;
      void openExamQuestion(examSet, question);
    });
  }, [
    isHydrated,
    onConsumePendingExamQuestion,
    openExamQuestion,
    pendingExamQuestion
  ]);

  // 响应抽认卡「跳回原对话」请求（原会话已删除时温和提示不报错）
  useEffect(() => {
    if (!isHydrated || !pendingSessionJump) return;
    if (consumedSessionJumpNonceRef.current === pendingSessionJump.nonce) {
      return;
    }
    consumedSessionJumpNonceRef.current = pendingSessionJump.nonce;
    onConsumePendingSessionJump?.();

    const target = sessions.find((s) => s.id === pendingSessionJump.sessionId);
    if (!target) {
      showToast('原解题会话已被删除，暂无法跳回原对话。', 'amber');
      return;
    }

    if (target.id !== activeSessionId && requestAbortRef.current) {
      abortActiveRequest('session_switch');
    }
    setActiveSessionId(target.id);
    setComposerNotice(null);
    showToast(`已跳回原解题会话「${target.title}」`, 'emerald');
  }, [
    abortActiveRequest,
    activeSessionId,
    isHydrated,
    onConsumePendingSessionJump,
    pendingSessionJump,
    sessions,
    showToast
  ]);

  const handleUpdateExamQuestionStatus = useCallback(
    async (nextStatus: QuestionStatus) => {
      if (!examContext) return;
      const updated = await updateQuestion(examContext.currentQuestion.id, {
        status: nextStatus
      });
      if (!updated) return;
      setExamContext((prev) =>
        prev
          ? {
              ...prev,
              currentQuestion: updated,
              questions: prev.questions.map((q) =>
                q.id === updated.id ? updated : q
              )
            }
          : null
      );
      onExamSetsMutated?.();
    },
    [examContext, onExamSetsMutated]
  );

  const handleStartExamQuestionGuidance = useCallback(() => {
    if (!activeSession || !examContext || isSendingAny || isCompressingImage) {
      return;
    }

    const question = examContext.currentQuestion;
    const nowIso = new Date().toISOString();
    const initialText =
      question.extractedText?.trim() ||
      `请看这道试卷题目（${question.label}），按苏格拉底方式引导我思考第一步，不要直接给答案。`;

    const userMsg: StoredChatMessage = {
      id: generateChatId('msg'),
      role: 'user',
      text: initialText,
      assetId: question.assetId,
      createdAt: nowIso
    };

    const nextMessages = [...activeSession.messages, userMsg];
    shouldAutoScrollRef.current = true;
    setShowScrollToBottom(false);

    setSessions((prev) =>
      prev.map((session) =>
        session.id === activeSession.id
          ? {
              ...session,
              messages: nextMessages,
              updatedAt: nowIso
            }
          : session
      )
    );

    void executeAssistantRequest(
      activeSession.id,
      activeSession.subject,
      nextMessages,
      activeSession.ragContext
    );
  }, [
    activeSession,
    examContext,
    executeAssistantRequest,
    isCompressingImage,
    isSendingAny
  ]);

  /**
   * 选错变式单选题后自动发起一次简短定向纠偏回复，并追加到对话流中
   */
  const executeRemedialRequest = useCallback(
    async (
      targetSessionId: string,
      subject: SubjectType,
      quiz: VariantQuiz,
      selectedOption: QuizOptionKey
    ) => {
      if (requestAbortRef.current) {
        return;
      }

      const controller = new AbortController();
      requestAbortRef.current = controller;
      abortReasonRef.current = null;
      setSendingSessionId(targetSessionId);
      setRequestKind('remedial');
      setErrorState((prev) => (prev?.sessionId === targetSessionId ? null : prev));
      setFailedRemedial((prev) =>
        prev?.sessionId === targetSessionId ? null : prev
      );

      const draftId = generateChatId('msg');
      const initialDraft: StreamingDraftState = {
        id: draftId,
        sessionId: targetSessionId,
        rawText: '',
        gemName: activeGem?.name,
        isDemo: settings.modelConfig.demoMode,
        isRemedial: true
      };
      streamingDraftRef.current = initialDraft;
      setStreamingDraft(initialDraft);

      const handleStreamDelta = (_delta: string, accumulated: string) => {
        if (controller.signal.aborted) return;
        if (streamingDraftRef.current?.id !== draftId) return;
        streamingDraftRef.current = {
          ...streamingDraftRef.current,
          rawText: accumulated
        };
        scheduleStreamingDraftFlush();
      };

      try {
        let remedialText = '';
        let isDemoReply = false;

        if (settings.modelConfig.demoMode) {
          const { generateDemoRemedialReply } = await import('./demoScript');
          remedialText = await generateDemoRemedialReply({
            subject,
            toneConfig: settings.toneConfig,
            quiz,
            selectedOption,
            signal: controller.signal,
            onDelta: handleStreamDelta
          });
          isDemoReply = true;
        } else {
          const remedialMessages = buildRemedialPrompt(
            quiz,
            selectedOption,
            settings.toneConfig
          );
          const response = await sendChatCompletionStream(
            settings.modelConfig,
            remedialMessages,
            {
              temperature: 0.4,
              signal: controller.signal,
              onDelta: handleStreamDelta
            }
          );

          if (!response.content.trim()) {
            throw new LlmServiceError(
              'INVALID_RESPONSE',
              '定向纠偏返回内容为空，请点击重试。'
            );
          }

          remedialText = stripReadyForQuizTag(response.content).cleanContent;
          isDemoReply = Boolean(response.isDemo);
        }

        const draftSnapshot =
          streamingDraftRef.current?.id === draftId
            ? streamingDraftRef.current
            : null;
        if (streamingDraftRef.current?.id === draftId) {
          clearStreamingDraft();
        }

        if (controller.signal.aborted) {
          const reason = abortReasonRef.current;
          if (reason === 'user_stop' || reason === 'session_switch') {
            commitStoppedPartialDraft(draftSnapshot);
          }
          return;
        }

        const remedialMsg: StoredChatMessage = {
          id: draftId,
          role: 'assistant',
          text: remedialText,
          gemName: activeGem?.name || undefined,
          isRemedial: true,
          isDemo: isDemoReply ? true : undefined,
          createdAt: new Date().toISOString()
        };

        setSessions((prev) =>
          prev.map((session) =>
            session.id === targetSessionId
              ? {
                  ...session,
                  messages: [...session.messages, remedialMsg],
                  updatedAt: remedialMsg.createdAt
                }
              : session
          )
        );
      } catch (error) {
        const draftSnapshot =
          streamingDraftRef.current?.id === draftId
            ? streamingDraftRef.current
            : null;
        if (streamingDraftRef.current?.id === draftId) {
          clearStreamingDraft();
        }

        if (
          controller.signal.aborted ||
          (error instanceof LlmServiceError && error.code === 'ABORTED')
        ) {
          const reason = abortReasonRef.current;
          if (reason === 'user_stop' || reason === 'session_switch') {
            commitStoppedPartialDraft(draftSnapshot, 'stopped');
          }
          return;
        }

        // 手机端切后台 / 弱网断流保底：只要已经输出了半截内容或推理，保留落盘不覆盖
        const hasPartialOutput = Boolean(
          draftSnapshot &&
            (draftSnapshot.rawText.trim().length > 0 ||
              (draftSnapshot.reasoningText &&
                draftSnapshot.reasoningText.trim().length > 0))
        );
        if (hasPartialOutput && draftSnapshot) {
          const isTimeout =
            error instanceof LlmServiceError && error.code === 'TIMEOUT';
          commitStoppedPartialDraft(
            draftSnapshot,
            isTimeout ? 'timeout' : 'network',
            isTimeout
              ? '响应超时，已保留当前输出内容，可点击「继续生成」续写。'
              : '网络中断或连接断开，已保留当前输出内容，可点击「继续生成」续写。'
          );
          return;
        }

        const message =
          error instanceof Error
            ? error.message
            : '定向纠偏生成失败，请点击重试。';
        setFailedRemedial({
          sessionId: targetSessionId,
          subject,
          quiz,
          selectedOption
        });
        setErrorState({
          sessionId: targetSessionId,
          message
        });
      } finally {
        if (requestAbortRef.current === controller) {
          requestAbortRef.current = null;
          abortReasonRef.current = null;
          setSendingSessionId(null);
          setRequestKind(null);
        }
      }
    },
    [
      clearStreamingDraft,
      commitStoppedPartialDraft,
      scheduleStreamingDraftFlush,
      settings.modelConfig,
      settings.toneConfig
    ]
  );

  /**
   * 独立触发变式单选题生成（不混入普通苏格拉底多轮历史，失败时卡片内安全提示重试）
   */
  const handleTriggerVariantQuiz = useCallback(async () => {
    const targetSession = activeSession;
    if (!targetSession) return;
    const hasAi = targetSession.messages.some((m) => m.role === 'assistant');
    if (!hasAi) return;

    // 若当前已有完整生成的变式题，直接滚动定位到卡片避免覆盖已作答记录
    if (targetSession.quizState?.status === 'ready' && targetSession.quizState.quiz) {
      scrollToQuizCard();
      return;
    }

    if (requestAbortRef.current || isCompressingImage) {
      return;
    }

    const existingAnchor = targetSession.quizState?.anchorMessageId;
    const anchorStillExists =
      existingAnchor &&
      targetSession.messages.some((msg) => msg.id === existingAnchor);
    const anchorMessageId = anchorStillExists
      ? existingAnchor
      : targetSession.messages[targetSession.messages.length - 1]?.id;

    const now = new Date().toISOString();
    const loadingState: StoredVariantQuizState = {
      status: 'loading',
      anchorMessageId,
      updatedAt: now
    };

    lockedQuizSessionsRef.current.delete(targetSession.id);
    setSessions((prev) =>
      prev.map((session) =>
        session.id === targetSession.id
          ? { ...session, quizState: loadingState, updatedAt: now }
          : session
      )
    );
    scrollToQuizCard();

    const controller = new AbortController();
    requestAbortRef.current = controller;
    setSendingSessionId(targetSession.id);
    setRequestKind('quiz');
    setErrorState((prev) => (prev?.sessionId === targetSession.id ? null : prev));

    try {
      let quiz: VariantQuiz;
      let isDemoQuiz = false;

      if (settings.modelConfig.demoMode) {
        const { generateDemoVariantQuiz } = await import('./demoScript');
        quiz = await generateDemoVariantQuiz({
          subject: targetSession.subject,
          messages: targetSession.messages,
          signal: controller.signal
        });
        isDemoQuiz = true;
      } else {
        const summary = summarizeConversationForQuiz(
          targetSession.messages,
          targetSession.title
        );
        const promptMessages = buildVariantQuizPrompt(
          targetSession.subject,
          summary
        );
        const response = await sendChatCompletion(
          settings.modelConfig,
          promptMessages,
          {
            temperature: 0.4,
            signal: controller.signal
          }
        );

        const parsed = parseVariantQuizJson(response.content);
        if (!parsed.ok) {
          if (controller.signal.aborted) return;
          const errNow = new Date().toISOString();
          setSessions((prev) =>
            prev.map((session) =>
              session.id === targetSession.id
                ? {
                    ...session,
                    quizState: {
                      status: 'error',
                      anchorMessageId,
                      errorMessage: parsed.error,
                      updatedAt: errNow
                    },
                    updatedAt: errNow
                  }
                : session
            )
          );
          return;
        }

        quiz = parsed.data;
        isDemoQuiz = Boolean(response.isDemo);
      }

      if (controller.signal.aborted) {
        return;
      }

      const readyNow = new Date().toISOString();
      setSessions((prev) =>
        prev.map((session) =>
          session.id === targetSession.id
            ? {
                ...session,
                quizState: {
                  status: 'ready',
                  anchorMessageId,
                  quiz,
                  isDemo: isDemoQuiz ? true : undefined,
                  updatedAt: readyNow
                },
                updatedAt: readyNow
              }
            : session
        )
      );
      scrollToQuizCard();
    } catch (error) {
      if (
        controller.signal.aborted ||
        (error instanceof LlmServiceError && error.code === 'ABORTED')
      ) {
        return;
      }

      const errNow = new Date().toISOString();
      const errMessage =
        error instanceof Error
          ? error.message
          : '变式题生成失败，请检查模型配置后点击重试。';

      setSessions((prev) =>
        prev.map((session) =>
          session.id === targetSession.id
            ? {
                ...session,
                quizState: {
                  status: 'error',
                  anchorMessageId,
                  errorMessage: errMessage,
                  updatedAt: errNow
                },
                updatedAt: errNow
              }
            : session
        )
      );
    } finally {
      if (requestAbortRef.current === controller) {
        requestAbortRef.current = null;
        setSendingSessionId(null);
        setRequestKind(null);
      }
    }
  }, [
    activeSession,
    isCompressingImage,
    scrollToQuizCard,
    settings.modelConfig
  ]);

  /**
   * 变式单选题本地判题：选定后立即锁定选项，选错静默写入错题本并自动追加定向纠偏回复
   */
  const handleSelectQuizOption = useCallback(
    (option: QuizOptionKey) => {
      const targetSession = activeSession;
      if (!targetSession) return;
      const quizState = targetSession.quizState;
      if (
        !quizState ||
        quizState.status !== 'ready' ||
        !quizState.quiz ||
        quizState.selectedOption
      ) {
        return;
      }

      if (
        requestAbortRef.current ||
        lockedQuizSessionsRef.current.has(targetSession.id)
      ) {
        return;
      }

      lockedQuizSessionsRef.current.add(targetSession.id);

      const quiz = quizState.quiz;
      const isWrong = option !== quiz.correctOption;
      const now = new Date().toISOString();

      if (isWrong) {
        const relatedExamTitle = getSessionRelatedExamTitle(targetSession);
        const saveResult = addMistake({
          subject: targetSession.subject,
          topic: quiz.topic,
          tags: quiz.tags,
          question: formatVariantQuizQuestionForMistake(quiz),
          wrongAttempt: `误选 ${option}：${quiz.options[option]}（${quiz.explanations[option]}）`,
          correctIdea: `正确答案 ${quiz.correctOption}：${quiz.options[quiz.correctOption]}。\n${quiz.correctIdea}`,
          source: 'variant-wrong',
          sessionTitle: targetSession.title,
          relatedExamTitle
        });

        if (saveResult.added) {
          onStorageMutated?.();
          showToast(
            `已自动收录至错题本（当前共 ${saveResult.totalCount} 题）`,
            'emerald'
          );
        } else {
          showToast(
            `错题本中已存在该题（当前共 ${saveResult.totalCount} 题）`,
            'amber'
          );
        }
      }

      setSessions((prev) =>
        prev.map((session) => {
          if (session.id !== targetSession.id || !session.quizState) {
            return session;
          }
          return {
            ...session,
            quizState: {
              ...session.quizState,
              selectedOption: option,
              autoMistakeSaved: isWrong ? true : undefined,
              updatedAt: now
            },
            updatedAt: now
          };
        })
      );

      if (isWrong) {
        void executeRemedialRequest(
          targetSession.id,
          targetSession.subject,
          quiz,
          option
        );
      }
    },
    [activeSession, executeRemedialRequest, onStorageMutated, showToast]
  );

  /**
   * 答对变式单选题后，用户手动收藏这道好题（source: 'manual'）
   */
  const handleManualCollectQuiz = useCallback(() => {
    const targetSession = activeSession;
    if (!targetSession) return;
    const quizState = targetSession.quizState;
    if (!quizState?.quiz || quizState.manualCollected) return;

    const quiz = quizState.quiz;
    const relatedExamTitle = getSessionRelatedExamTitle(targetSession);
    const saveResult = addMistake({
      subject: targetSession.subject,
      topic: quiz.topic,
      tags: quiz.tags,
      question: formatVariantQuizQuestionForMistake(quiz),
      correctIdea: `正确答案 ${quiz.correctOption}：${quiz.options[quiz.correctOption]}。\n${quiz.correctIdea}`,
      source: 'manual',
      sessionTitle: targetSession.title,
      relatedExamTitle
    });

    const now = new Date().toISOString();
    setSessions((prev) =>
      prev.map((session) =>
        session.id === targetSession.id && session.quizState
          ? {
              ...session,
              quizState: {
                ...session.quizState,
                manualCollected: true,
                updatedAt: now
              }
            }
          : session
      )
    );

    if (saveResult.added) {
      onStorageMutated?.();
      showToast(
        `已手动收藏至错题本（当前共 ${saveResult.totalCount} 题）`,
        'emerald'
      );
    } else {
      showToast(
        `错题本中已存在该题（当前共 ${saveResult.totalCount} 题）`,
        'amber'
      );
    }
  }, [activeSession, onStorageMutated, showToast]);

  /**
   * 普通 AI 引导气泡手动收藏：question 优先取会话原始用户题干（纯图题回退会话标题），correctIdea 取当前 AI 引导要点
   */
  const handleManualCollectMessage = useCallback(
    (msg: StoredChatMessage) => {
      if (msg.role !== 'assistant' || msg.manualCollected) return;

      const targetSession = activeSession;
      if (!targetSession) return;
      const firstUserTextMsg = targetSession.messages.find(
        (m) => m.role === 'user' && m.text.trim().length > 0
      );
      const question = firstUserTextMsg
        ? firstUserTextMsg.text.trim()
        : targetSession.title;
      const cleanIdea = stripReadyForQuizTag(msg.text).cleanContent;
      if (!cleanIdea) return;

      const relatedExamTitle = getSessionRelatedExamTitle(targetSession, msg);
      const saveResult = addMistake({
        subject: targetSession.subject,
        topic: targetSession.title,
        tags: [SUBJECT_LABELS[targetSession.subject].full, '引导收藏'],
        question,
        correctIdea: cleanIdea,
        source: 'manual',
        sessionTitle: targetSession.title,
        relatedExamTitle
      });

      setSessions((prev) =>
        prev.map((session) =>
          session.id === targetSession.id
            ? {
                ...session,
                messages: session.messages.map((item) =>
                  item.id === msg.id ? { ...item, manualCollected: true } : item
                )
              }
            : session
        )
      );

      if (saveResult.added) {
        onStorageMutated?.();
        showToast(
          `已收藏至错题本（当前共 ${saveResult.totalCount} 题）`,
          'emerald'
        );
      } else {
        showToast(
          `错题本中已存在该题（当前共 ${saveResult.totalCount} 题）`,
          'amber'
        );
      }
    },
    [activeSession, onStorageMutated, showToast]
  );

  const handleCopyMessage = useCallback(
    async (msg: StoredChatMessage) => {
      const cleanMarkdown = stripReadyForQuizTag(msg.text).cleanContent;
      if (!cleanMarkdown) return;
      const ok = await copyTextWithFallback(cleanMarkdown);
      if (ok) {
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
        setCopiedMsgId(msg.id);
        copyTimerRef.current = window.setTimeout(() => {
          setCopiedMsgId(null);
          copyTimerRef.current = null;
        }, 1500);
      } else {
        showToast('当前环境暂不支持自动复制，请长按手动选择文本', 'amber');
      }
    },
    [showToast]
  );

  const handleImageFile = useCallback(
    async (file: File, source: 'upload' | 'paste' | 'drop' = 'upload') => {
      setComposerNotice(null);
      setIsCompressingImage(true);
      try {
        const compressed = await compressImageFile(file);
        setPendingImage(compressed);
        const sizeLabel = formatByteSize(compressed.compressedBytes);
        if (source === 'paste') {
          showToast(
            compressed.passthrough
              ? `已粘贴截图（原图无损 ${sizeLabel}）`
              : `已粘贴截图（优化至 ${sizeLabel}）`,
            'emerald'
          );
        } else if (source === 'drop') {
          showToast(
            compressed.passthrough
              ? `已拖入图片（原图无损 ${sizeLabel}）`
              : `已拖入图片（优化至 ${sizeLabel}）`,
            'emerald'
          );
        }
      } catch (error) {
        setComposerNotice(
          error instanceof Error ? error.message : '图片处理失败，请重试。'
        );
      } finally {
        setIsCompressingImage(false);
      }
    },
    [showToast]
  );

  handleImageFileRef.current = handleImageFile;

  const handleFileInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) {
      void handleImageFile(file, 'upload');
    }
  };

  const handleTextareaPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pastedFiles = Array.from(event.clipboardData?.files ?? []);
    const pdfFile = pastedFiles.find(
      (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
    );
    if (pdfFile) {
      event.preventDefault();
      setPendingPdfHint(pdfFile);
      showToast('检测到 PDF 试卷文件，可一键前往框选切题台导入。', 'amber');
      return;
    }
    const imageFile = extractImageFileFromClipboard(event.clipboardData);
    if (!imageFile) return;
    event.preventDefault();
    void handleImageFile(imageFile, 'paste');
  };

  const handleComposerDragEnter = (event: React.DragEvent<HTMLDivElement>) => {
    if (!Array.from(event.dataTransfer.types).includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    dragCounterRef.current += 1;
    setIsDragOverComposer(true);
  };

  const handleComposerDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (!Array.from(event.dataTransfer.types).includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
  };

  const handleComposerDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    if (!Array.from(event.dataTransfer.types).includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDragOverComposer(false);
    }
  };

  const handleComposerDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragCounterRef.current = 0;
    setIsDragOverComposer(false);
    if (isSendingAny || isCompressingImage) return;

    const files = Array.from(event.dataTransfer.files ?? []);
    const pdfFile = files.find(
      (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
    );
    if (pdfFile) {
      setPendingPdfHint(pdfFile);
      setComposerNotice(null);
      showToast('检测到 PDF 试卷，点击输入栏上方提示即可进入框选切题台。', 'amber');
      return;
    }
    const imageFile = files.find((f) => f.type.startsWith('image/'));
    if (!imageFile) {
      setComposerNotice('拖入的文件不是图片或 PDF，请选择 PNG / JPG / WebP 截图或整卷 PDF。');
      return;
    }
    void handleImageFile(imageFile, 'drop');
  };

  const handleSendMessage = async () => {
    if (!canSend || !activeSession) return;

    const targetSession = activeSession;
    const trimmedText = inputText.trim();
    const pendingSnapshot = pendingImage;
    const nowIso = new Date().toISOString();

    let assetId: string | undefined;
    let fallbackImageDataUrl: string | undefined;

    if (pendingSnapshot) {
      try {
        const savedAsset = await saveDataUrlAsAsset(pendingSnapshot.dataUrl, {
          sessionId: targetSession.id,
          width: pendingSnapshot.width,
          height: pendingSnapshot.height,
          createdAt: nowIso
        });
        assetId = savedAsset.id;
      } catch {
        fallbackImageDataUrl = pendingSnapshot.dataUrl;
      }
    } else if (
      targetSession.messages.length === 0 &&
      examContext?.currentQuestion.assetId
    ) {
      // 整卷单题首次直接输入思路发送时，自动附带当前题目的裁剪原图
      assetId = examContext.currentQuestion.assetId;
    }

    const userMsg: StoredChatMessage = {
      id: generateChatId('msg'),
      role: 'user',
      text: trimmedText,
      assetId,
      imageDataUrl: fallbackImageDataUrl,
      createdAt: nowIso
    };

    const nextMessages = [...targetSession.messages, userMsg];
    const shouldAutoName =
      targetSession.messages.length === 0 &&
      isDefaultPlaceholderTitle(targetSession.title, targetSession.subject);

    const nextTitle = shouldAutoName
      ? trimmedText
        ? buildAutoSessionTitle(trimmedText, targetSession.title, AUTO_TITLE_MAX_CHARS)
        : targetSession.subjectId === UNCLASSIFIED_SUBJECT_ID
          ? '截图题引导'
          : `${SUBJECT_LABELS[targetSession.subject].short}截图题引导`
      : targetSession.title;

    let autoClassified =
      targetSession.messages.length === 0 &&
      targetSession.subjectId === UNCLASSIFIED_SUBJECT_ID &&
      trimmedText &&
      targetSession.sessionKind !== 'creator'
        ? classifySubjectStrongMatch(trimmedText, subjects)
        : null;
    if (
      targetSession.messages.length === 0 &&
      targetSession.subjectId === UNCLASSIFIED_SUBJECT_ID &&
      !autoClassified &&
      demoMode &&
      trimmedText &&
      targetSession.sessionKind !== 'creator'
    ) {
      if (trimmedText.includes('泰勒展开') && trimmedText.includes('Canvas')) {
        autoClassified = { subject: 'calculus', subjectId: 'calculus' };
      } else if (trimmedText.includes('正交变换法') && trimmedText.includes('配方法')) {
        autoClassified = { subject: 'linalg', subjectId: 'linalg' };
      }
    }
    const effectiveSubject = autoClassified?.subject ?? targetSession.subject;
    const effectiveSubjectId =
      autoClassified?.subjectId ?? targetSession.subjectId ?? effectiveSubject;

    shouldAutoScrollRef.current = true;
    setShowScrollToBottom(false);

    setSessions((prev) =>
      prev.map((session) =>
        session.id === targetSession.id
          ? {
              ...session,
              title: nextTitle,
              subject: effectiveSubject,
              subjectId: effectiveSubjectId,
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
      effectiveSubject,
      nextMessages,
      targetSession.ragContext,
      undefined,
      shouldAutoName
        ? {
            stage1Title: nextTitle,
            firstUserText: trimmedText,
            hasImage: Boolean(assetId || fallbackImageDataUrl)
          }
        : undefined
    );
  };

  const handleQuickAction = (actionType: SocraticActionType) => {
    if (escapeButtonsDisabled || !activeSession) return;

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
    shouldAutoScrollRef.current = true;
    setShowScrollToBottom(false);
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
      nextMessages,
      targetSession.ragContext
    );
  };

  const handleUnlockFullSolution = useCallback(() => {
    if (!activeSession || isSendingAny || isCompressingImage) return;
    const targetSession = activeSession;
    const unlockMsg: StoredChatMessage = {
      id: generateChatId('msg'),
      role: 'user',
      text: '我已独立思考过，现在请直接给出这道题的完整推导过程与最终答案。',
      actionType: 'UNLOCK_FULL_SOLUTION',
      createdAt: new Date().toISOString()
    };
    const nextMessages = [...targetSession.messages, unlockMsg];
    shouldAutoScrollRef.current = true;
    setShowScrollToBottom(false);
    setSessions((prev) =>
      prev.map((session) =>
        session.id === targetSession.id
          ? {
              ...session,
              messages: nextMessages,
              updatedAt: unlockMsg.createdAt
            }
          : session
      )
    );
    void executeAssistantRequest(
      targetSession.id,
      targetSession.subject,
      nextMessages,
      targetSession.ragContext
    );
  }, [activeSession, executeAssistantRequest, isCompressingImage, isSendingAny]);

  const handleContinueInterruptedMessage = useCallback(
    async (targetMsg: StoredChatMessage) => {
      if (!activeSession || targetMsg.role !== 'assistant' || isSendingAny) {
        return;
      }
      if (requestAbortRef.current) return;

      const targetSession = activeSession;
      const targetIdx = targetSession.messages.findIndex(
        (m) => m.id === targetMsg.id
      );
      if (targetIdx === -1) return;

      const historyThroughTarget = targetSession.messages.slice(0, targetIdx + 1);
      const baseText = targetMsg.text === '（思考尚未完成即中断，可点击下方继续生成）'
        ? ''
        : targetMsg.text;
      const baseReasoning = targetMsg.reasoning ?? '';

      const controller = new AbortController();
      requestAbortRef.current = controller;
      abortReasonRef.current = null;
      setSendingSessionId(targetSession.id);
      setRequestKind('chat');
      setErrorState((prev) =>
        prev?.sessionId === targetSession.id ? null : prev
      );

      // P0-1：续写流式期间走 streamingDraftRef + requestAnimationFrame 节流渲染，仅结束/中止/失败时单次写回 sessions
      let latestAppended = '';
      let latestReasoning = baseReasoning;
      const draftId = `cont_draft_${targetMsg.id}`;

      const applyPatch = (patch: Partial<StoredChatMessage>) => {
        setSessions((prev) =>
          prev.map((session) =>
            session.id === targetSession.id
              ? {
                  ...session,
                  messages: session.messages.map((m) =>
                    m.id === targetMsg.id ? { ...m, ...patch } : m
                  )
                }
              : session
          )
        );
      };

      const initialDraft: StreamingDraftState = {
        id: draftId,
        sessionId: targetSession.id,
        rawText: baseText,
        reasoningText: baseReasoning || undefined,
        isDemo: settings.modelConfig.demoMode,
        continuingMessageId: targetMsg.id
      };
      streamingDraftRef.current = initialDraft;
      setStreamingDraft(initialDraft);

      try {
        if (settings.modelConfig.demoMode) {
          const demoCont = '\n\n（续写完成）请先核对换元后的新积分形式，并检查定义域边界与积分常数 $+C$。';
          latestAppended = demoCont;
          const stripped = stripReadyForQuizTag(`${baseText}${demoCont}`);
          applyPatch({
            text: stripped.cleanContent,
            stopped: undefined,
            interrupted: undefined,
            interruptedMessage: undefined
          });
          return;
        }

        const continuationPrompt: StoredChatMessage = {
          id: `cont_${Date.now()}`,
          role: 'user',
          text: '请紧接你上一条中断的位置继续输出剩余内容，不要重复已经输出过的文字或公式。',
          createdAt: new Date().toISOString()
        };

        const agentRes = await runAgentTurn({
          sessionId: targetSession.id,
          sessionTitle: targetSession.title,
          subject: targetSession.subject,
          historySnapshot: [...historyThroughTarget, continuationPrompt],
          settings,
          searchConfig,
          activeGem: activeGem
            ? {
                id: activeGem.id,
                name: activeGem.name,
                strategyPrompt: activeGem.config.strategyPrompt
              }
            : undefined,
          sessionKind: targetSession.sessionKind,
          boundRagDocIds: activeGem?.config.boundRagDocIds,
          ragHints: [],
          memoryInjectionEnabled,
          flashcardEnabled,
          tutorMode,
          signal: controller.signal,
          onDelta: (_d, accumulated) => {
            if (controller.signal.aborted) return;
            latestAppended = accumulated;
            if (streamingDraftRef.current?.id !== draftId) return;
            streamingDraftRef.current = {
              ...streamingDraftRef.current,
              rawText: `${baseText}${accumulated}`
            };
            scheduleStreamingDraftFlush();
          },
          onReasoningDelta: (_d, accumulated) => {
            if (controller.signal.aborted) return;
            latestReasoning = baseReasoning
              ? `${baseReasoning}\n\n${accumulated}`
              : accumulated;
            if (streamingDraftRef.current?.id !== draftId) return;
            streamingDraftRef.current = {
              ...streamingDraftRef.current,
              reasoningText: latestReasoning
            };
            scheduleStreamingDraftFlush();
          }
        });

        const mergedFinal = stripReadyForQuizTag(
          `${baseText}${agentRes.content || latestAppended}`
        );
        applyPatch({
          text: mergedFinal.cleanContent,
          reasoning: latestReasoning.trim() || undefined,
          readyForQuiz: mergedFinal.readyForQuiz ? true : targetMsg.readyForQuiz,
          stopped: undefined,
          interrupted: undefined,
          interruptedMessage: undefined
        });
      } catch (error) {
        const isTimeout =
          error instanceof LlmServiceError && error.code === 'TIMEOUT';
        const isUserStop = controller.signal.aborted;
        applyPatch({
          text: `${baseText}${latestAppended}`.trim() || targetMsg.text,
          reasoning: latestReasoning.trim() || undefined,
          stopped: true,
          interrupted: isUserStop ? 'stopped' : isTimeout ? 'timeout' : 'network',
          interruptedMessage: isUserStop
            ? '已暂停续写，已保留当前内容。'
            : isTimeout
              ? '续写超时，已保留当前内容。'
              : '续写时连接中断，已保留当前内容。'
        });
      } finally {
        clearStreamingDraft();
        if (requestAbortRef.current === controller) {
          requestAbortRef.current = null;
          abortReasonRef.current = null;
          setSendingSessionId(null);
          setRequestKind(null);
        }
      }
    },
    [
      activeGem,
      activeSession,
      flashcardEnabled,
      isSendingAny,
      memoryInjectionEnabled,
      searchConfig,
      setSessions,
      settings
    ]
  );

  const handlePickSampleProblem = (sample: WelcomeSampleProblem) => {
    if (isSendingAny || isCompressingImage || !activeSession) return;

    const targetSession = activeSession;
    const userMsg: StoredChatMessage = {
      id: generateChatId('msg'),
      role: 'user',
      text: sample.promptText,
      createdAt: new Date().toISOString()
    };

    const nextMessages = [...targetSession.messages, userMsg];
    shouldAutoScrollRef.current = true;
    setShowScrollToBottom(false);

    setSessions((prev) =>
      prev.map((session) =>
        session.id === targetSession.id
          ? {
              ...session,
              subject: sample.subject,
              subjectId: sample.subject,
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

  const handlePickAgentDemo = (demo: WelcomeAgentDemoItem) => {
    if (isSendingAny || isCompressingImage || !activeSession) return;
    if (!searchConfig.agentToolsEnabled && onChangeSearchConfig) {
      onChangeSearchConfig({ ...searchConfig, agentToolsEnabled: true });
    }
    const targetSession = activeSession;
    const userMsg: StoredChatMessage = {
      id: generateChatId('msg'),
      role: 'user',
      text: demo.promptText,
      createdAt: new Date().toISOString()
    };
    const nextMessages = [...targetSession.messages, userMsg];
    shouldAutoScrollRef.current = true;
    setShowScrollToBottom(false);
    setSessions((prev) =>
      prev.map((session) =>
        session.id === targetSession.id
          ? {
              ...session,
              subject: demo.subject,
              subjectId: demo.subject,
              title: demo.sessionTitle,
              messages: nextMessages,
              updatedAt: userMsg.createdAt
            }
          : session
      )
    );
    setComposerNotice(null);
    void executeAssistantRequest(
      targetSession.id,
      demo.subject,
      nextMessages,
      undefined,
      true
    );
  };

  const handleUndoToolAction = useCallback(
    async (msgId: string, entry: AgentToolTraceEntry) => {
      if (!entry.undoAction || entry.undone || !activeSession) return;
      const result = await executeToolUndo(entry.undoAction);
      setSessions((prev) =>
        prev.map((session) => {
          if (session.id !== activeSession.id) return session;
          return {
            ...session,
            messages: session.messages.map((m) => {
              if (m.id !== msgId || !m.toolTrace) return m;
              return {
                ...m,
                toolTrace: m.toolTrace.map((t) =>
                  t.id === entry.id
                    ? { ...t, status: 'undone', undone: true }
                    : t
                )
              };
            })
          };
        })
      );
      onStorageMutated?.();
      showToast(result.message, result.ok ? 'emerald' : 'amber');
    },
    [activeSession, onStorageMutated, showToast, setSessions]
  );

  const handleConfirmPluginInstall = useCallback(
    async (msgId: string, entry: AgentToolTraceEntry) => {
      if (!entry.pendingInstall || !activeSession) return;
      const limits = getQuotaLimits(searchConfig.quotaTier);
      const res = await importDeclarativePluginJson(entry.pendingInstall.rawJson, {
        maxBytes: limits.maxPluginJsonBytes,
        maxWidgetBytes: limits.maxAiWidgetJsonBytes,
        source: 'ai'
      });
      if (!res.ok) {
        showToast(res.error, 'amber');
        return;
      }
      const nextPlugins = await listDeclarativePlugins();
      onPluginsChanged?.(nextPlugins);
      onStorageMutated?.();

      setSessions((prev) =>
        prev.map((session) => {
          if (session.id !== activeSession.id) return session;
          return {
            ...session,
            messages: session.messages.map((m) => {
              if (m.id !== msgId || !m.toolTrace) return m;
              return {
                ...m,
                toolTrace: m.toolTrace.map((t) =>
                  t.id === entry.id
                    ? {
                        ...t,
                        status: 'installed',
                        summary: `已安全安装插件「${res.plugin.name}」并即时生效。`,
                        pendingInstall: t.pendingInstall
                          ? { ...t.pendingInstall, status: 'installed' }
                          : undefined
                      }
                    : t
                )
              };
            })
          };
        })
      );
      showToast(`已安全安装插件「${res.plugin.name}」，无需刷新立即生效。`, 'emerald');
    },
    [
      activeSession,
      onPluginsChanged,
      onStorageMutated,
      searchConfig.quotaTier,
      setSessions,
      showToast
    ]
  );

  const handleDismissPluginInstall = useCallback(
    (msgId: string, entry: AgentToolTraceEntry) => {
      if (!entry.pendingInstall || !activeSession) return;
      setSessions((prev) =>
        prev.map((session) => {
          if (session.id !== activeSession.id) return session;
          return {
            ...session,
            messages: session.messages.map((m) => {
              if (m.id !== msgId || !m.toolTrace) return m;
              return {
                ...m,
                toolTrace: m.toolTrace.map((t) =>
                  t.id === entry.id
                    ? {
                        ...t,
                        status: 'dismissed',
                        summary: `已取消安装插件「${entry.pendingInstall!.name}」。`,
                        pendingInstall: t.pendingInstall
                          ? { ...t.pendingInstall, status: 'dismissed' }
                          : undefined
                      }
                    : t
                )
              };
            })
          };
        })
      );
    },
    [activeSession, setSessions]
  );

  const handleRetryLastTurn = () => {
    if (isSendingAny || !activeSession) return;
    if (failedRemedial && failedRemedial.sessionId === activeSession.id) {
      void executeRemedialRequest(
        failedRemedial.sessionId,
        failedRemedial.subject,
        failedRemedial.quiz,
        failedRemedial.selectedOption
      );
      return;
    }
    if (activeSession.messages.length === 0) return;
    void executeAssistantRequest(
      activeSession.id,
      activeSession.subject,
      activeSession.messages,
      activeSession.ragContext
    );
  };

  const handleExportMarkdown = useCallback(async () => {
    if (!activeSession || activeSession.messages.length === 0) {
      showToast('当前会话暂无对话内容，发送题目后再导出 Markdown。', 'amber');
      return;
    }
    try {
      const result = await exportSessionAsMarkdown(activeSession);
      showToast(`已导出 Markdown 复盘笔记：${result.fileName}`, 'emerald');
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : 'Markdown 导出失败，请稍后重试。',
        'amber'
      );
    }
  }, [activeSession, showToast]);

  const handleRegenerateAssistantMessage = useCallback(
    (targetMsg: StoredChatMessage) => {
      if (!activeSession || targetMsg.role !== 'assistant' || isSendingAny) return;

      const targetSession = activeSession;
      const targetIdx = targetSession.messages.findIndex(
        (m) => m.id === targetMsg.id
      );
      if (targetIdx === -1) return;

      if (requestAbortRef.current) {
        abortActiveRequest('regenerate');
      }

      const nextMessages = targetSession.messages.slice(0, targetIdx);
      const removedMessages = targetSession.messages.slice(targetIdx);
      const removedCanvasIds = new Set(
        removedMessages.flatMap((m) =>
          (m.toolTrace ?? [])
            .map((t) => t.canvasArtifact?.artifactId)
            .filter((id): id is string => Boolean(id))
        )
      );
      if (activeCanvas && removedCanvasIds.has(activeCanvas.artifactId)) {
        setActiveCanvas(null);
        setCanvasFullscreen(false);
      }

      clearCompactionCache(targetSession.id);
      setCompactedNotice((prev) =>
        prev?.sessionId === targetSession.id ? null : prev
      );
      setEditingMsgId(null);
      setEditingDraft('');

      const shouldKeepQuiz = Boolean(
        targetSession.quizState?.anchorMessageId &&
          nextMessages.some((m) => m.id === targetSession.quizState!.anchorMessageId)
      );
      if (!shouldKeepQuiz && targetSession.quizState) {
        lockedQuizSessionsRef.current.delete(targetSession.id);
      }

      const nowIso = new Date().toISOString();
      shouldAutoScrollRef.current = true;
      setShowScrollToBottom(false);

      setSessions((prev) =>
        prev.map((session) =>
          session.id === targetSession.id
            ? {
                ...session,
                messages: nextMessages,
                quizState: shouldKeepQuiz ? session.quizState : undefined,
                updatedAt: nowIso
              }
            : session
        )
      );

      // 末尾为定向纠偏回复且存在有效变式题作答态时，重跑定向纠偏
      if (
        targetMsg.isRemedial &&
        targetSession.quizState?.quiz &&
        targetSession.quizState.selectedOption
      ) {
        void executeRemedialRequest(
          targetSession.id,
          targetSession.subject,
          targetSession.quizState.quiz,
          targetSession.quizState.selectedOption
        );
        return;
      }

      if (nextMessages.length === 0) return;

      void executeAssistantRequest(
        targetSession.id,
        targetSession.subject,
        nextMessages,
        targetSession.ragContext
      );
    },
    [
      abortActiveRequest,
      activeCanvas,
      activeSession,
      executeAssistantRequest,
      executeRemedialRequest,
      isSendingAny,
      setSessions
    ]
  );

  const handleStartEditUserMessage = useCallback(
    (targetMsg: StoredChatMessage) => {
      if (isSendingAny || targetMsg.role !== 'user') return;
      setEditingMsgId(targetMsg.id);
      setEditingDraft(targetMsg.text);
    },
    [isSendingAny]
  );

  const handleCancelEditUserMessage = useCallback(() => {
    setEditingMsgId(null);
    setEditingDraft('');
  }, []);

  const handleConfirmEditUserMessage = useCallback(
    (targetMsg: StoredChatMessage) => {
      if (!activeSession || targetMsg.role !== 'user' || isSendingAny) return;
      const trimmedDraft = editingDraft.trim();
      const hasAttachment = Boolean(targetMsg.assetId || targetMsg.imageDataUrl);
      if (!trimmedDraft && !hasAttachment) return;

      const targetSession = activeSession;
      const targetIdx = targetSession.messages.findIndex(
        (m) => m.id === targetMsg.id
      );
      if (targetIdx === -1) return;

      if (requestAbortRef.current) {
        abortActiveRequest('regenerate');
      }

      const nowIso = new Date().toISOString();
      const updatedUserMsg: StoredChatMessage = {
        ...targetMsg,
        text: trimmedDraft,
        createdAt: nowIso
      };
      const nextMessages = [
        ...targetSession.messages.slice(0, targetIdx),
        updatedUserMsg
      ];
      const removedMessages = targetSession.messages.slice(targetIdx + 1);
      const removedCanvasIds = new Set(
        removedMessages.flatMap((m) =>
          (m.toolTrace ?? [])
            .map((t) => t.canvasArtifact?.artifactId)
            .filter((id): id is string => Boolean(id))
        )
      );
      if (activeCanvas && removedCanvasIds.has(activeCanvas.artifactId)) {
        setActiveCanvas(null);
        setCanvasFullscreen(false);
      }

      clearCompactionCache(targetSession.id);
      setCompactedNotice((prev) =>
        prev?.sessionId === targetSession.id ? null : prev
      );

      const shouldKeepQuiz = Boolean(
        targetSession.quizState?.anchorMessageId &&
          nextMessages.some((m) => m.id === targetSession.quizState!.anchorMessageId)
      );
      if (!shouldKeepQuiz && targetSession.quizState) {
        lockedQuizSessionsRef.current.delete(targetSession.id);
      }

      // 编辑的是首条用户提问时，清空旧 ragContext 以便按新题干重新检索真题
      const isEditingFirstUserMsg =
        targetSession.messages.findIndex((m) => m.role === 'user') === targetIdx;
      const nextRagContext = isEditingFirstUserMsg
        ? undefined
        : targetSession.ragContext;
      const nextRelatedExamTitle = isEditingFirstUserMsg
        ? undefined
        : targetSession.relatedExamTitle;

      setEditingMsgId(null);
      setEditingDraft('');
      shouldAutoScrollRef.current = true;
      setShowScrollToBottom(false);

      setSessions((prev) =>
        prev.map((session) =>
          session.id === targetSession.id
            ? {
                ...session,
                messages: nextMessages,
                quizState: shouldKeepQuiz ? session.quizState : undefined,
                ragContext: nextRagContext,
                relatedExamTitle: nextRelatedExamTitle,
                updatedAt: nowIso
              }
            : session
        )
      );

      void executeAssistantRequest(
        targetSession.id,
        targetSession.subject,
        nextMessages,
        nextRagContext
      );
    },
    [
      abortActiveRequest,
      activeCanvas,
      activeSession,
      editingDraft,
      executeAssistantRequest,
      isSendingAny,
      setSessions
    ]
  );

  const handleToggleRagExpand = useCallback((msgId: string) => {
    setExpandedRagMsgIds((prev) => ({
      ...prev,
      [msgId]: !prev[msgId]
    }));
  }, []);

  const handleOpenLightbox = useCallback((src: string, assetId?: string) => {
    setLightboxState({ src, assetId: assetId ?? null });
  }, []);

  const handleRetryVariantQuiz = useCallback(() => {
    void handleTriggerVariantQuiz();
  }, [handleTriggerVariantQuiz]);

  const handleCopyMessageCb = useCallback(
    (msg: StoredChatMessage) => {
      void handleCopyMessage(msg);
    },
    [handleCopyMessage]
  );

  const handleAddMessageToTodo = useCallback(
    async (msg: StoredChatMessage) => {
      if (!activeSession) return;
      const baseTitle = activeSession.title.trim() || '当前题目复盘';
      const title = `复盘：${baseTitle}`.slice(0, 72);
      try {
        await appendQuickDailyTodo({
          title,
          estimatedMinutes: 15,
          linkedTab: 'chat'
        });
        onStorageMutated?.();
        showToast(`已将「${title}」加入今日待办`, 'emerald');
      } catch {
        showToast('加入今日待办失败，请稍后重试', 'amber');
      }
      void msg;
    },
    [activeSession, onStorageMutated, showToast]
  );

  const handleCreateFlashcardFromMessage = useCallback(
    (msg: StoredChatMessage) => {
      if (!activeSession) return;
      const firstUserTextMsg = activeSession.messages.find(
        (m) => m.role === 'user' && m.text.trim().length > 0
      );
      const front = firstUserTextMsg
        ? firstUserTextMsg.text.trim()
        : activeSession.title;
      const back = stripReadyForQuizTag(msg.text).cleanContent;
      setFlashcardDraft({
        subject: activeSession.subject,
        front,
        back,
        tags: [SUBJECT_LABELS[activeSession.subject].full],
        sourceSessionId: activeSession.id,
        sourceSessionTitle: activeSession.title,
        sourceMessageId: msg.id
      });
    },
    [activeSession]
  );

  const handleCreateFlashcardFromReview = useCallback(() => {
    if (!activeSession || !reviewSummary?.unlocked) return;
    const backLines = [
      `**核心切入点**：${reviewSummary.coreTakeaway}`
    ];
    if (reviewSummary.keySteps.length > 0) {
      backLines.push(
        '',
        '**关键步骤**：',
        ...reviewSummary.keySteps.map((s, idx) => `${idx + 1}. ${s}`)
      );
    }
    setFlashcardDraft({
      subject: activeSession.subject,
      front: reviewSummary.problemSnippet || activeSession.title,
      back: backLines.join('\n'),
      tags: reviewSummary.tags,
      sourceSessionId: activeSession.id,
      sourceSessionTitle: activeSession.title
    });
  }, [activeSession, reviewSummary]);

  const handleTriggerVariantQuizCb = useCallback(() => {
    void handleTriggerVariantQuiz();
  }, [handleTriggerVariantQuiz]);

  const handleInsertLatexFromWidget = useCallback(
    (latex: string) => {
      const normalized = normalizeInsertedLatex(latex);
      if (!normalized) return;
      setInputText((prev) => {
        const el = textareaRef.current;
        if (
          el &&
          document.activeElement === el &&
          typeof el.selectionStart === 'number' &&
          typeof el.selectionEnd === 'number'
        ) {
          const start = el.selectionStart;
          const end = el.selectionEnd;
          const next = prev.slice(0, start) + normalized + prev.slice(end);
          window.requestAnimationFrame(() => {
            const target = textareaRef.current;
            if (!target) return;
            const pos = start + normalized.length;
            if (focusElementIfDesktop(target, { preventScroll: true }) || document.activeElement === target) {
              target.setSelectionRange(pos, pos);
            }
          });
          return next;
        }
        return prev ? `${prev}${prev.endsWith('\n') || prev.endsWith(' ') ? '' : ' '}${normalized}` : normalized;
      });
      showToast('已插入组件内容至输入框草稿（不会自动发送）。', 'emerald');
    },
    [showToast]
  );

  const handleSendPromptFromWidget = useCallback(
    (prompt: string) => {
      const cleaned = prompt.trim();
      if (!cleaned) return;
      setInputText((prev) =>
        prev ? `${prev}\n${cleaned}` : cleaned
      );
      window.requestAnimationFrame(() => {
        focusElementIfDesktop(textareaRef.current, { preventScroll: true });
      });
      showToast('已填入输入框草稿，请核对后手动点击发送。', 'amber');
    },
    [showToast]
  );

  const handleRunQuickCommand = useCallback(
    (text: string) => {
      if (isSendingAny || isCompressingImage || !activeSession) return;
      const trimmed = text.trim();
      if (!trimmed) return;
      const targetSession = activeSession;
      const userMsg: StoredChatMessage = {
        id: generateChatId('msg'),
        role: 'user',
        text: trimmed,
        createdAt: new Date().toISOString()
      };
      const nextMessages = [...targetSession.messages, userMsg];
      shouldAutoScrollRef.current = true;
      setShowScrollToBottom(false);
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
      setComposerNotice(null);
      void executeAssistantRequest(
        targetSession.id,
        targetSession.subject,
        nextMessages,
        targetSession.ragContext
      );
    },
    [activeSession, executeAssistantRequest, isCompressingImage, isSendingAny, setSessions]
  );

  const handleToggleSymbolBar = useCallback(() => {
    setSymbolBarOpen((prev) => !prev);
  }, []);

  const applySymbolTemplate = useCallback(
    (template: MathSymbolTemplate) => {
      const el = textareaRef.current;
      const currentVal = el ? el.value : inputText;
      const selStart =
        el && typeof el.selectionStart === 'number'
          ? el.selectionStart
          : currentVal.length;
      const selEnd =
        el && typeof el.selectionEnd === 'number'
          ? el.selectionEnd
          : selStart;

      const { nextValue, nextSelectionStart, nextSelectionEnd } =
        computeMathTemplateInsertion(currentVal, selStart, selEnd, template);

      setInputText(nextValue);
      window.requestAnimationFrame(() => {
        const target = textareaRef.current;
        if (!target) return;
        const alreadyFocused = document.activeElement === target;
        if (!alreadyFocused && !focusElementIfDesktop(target, { preventScroll: true })) {
          return;
        }
        target.setSelectionRange(nextSelectionStart, nextSelectionEnd);
      });
    },
    [inputText]
  );

  const handleInsertSymbolTemplate = useCallback(
    (template: MathSymbolTemplate) => {
      // 中文 IME 组合态未上屏时，先排队等待 compositionend 结束再精准插入，避免光标错位或吞字
      if (isComposingRef.current) {
        pendingSymbolTemplateRef.current = template;
        textareaRef.current?.blur();
        if (shouldAllowAutoFocus()) {
          textareaRef.current?.focus({ preventScroll: true });
        }
        return;
      }
      applySymbolTemplate(template);
    },
    [applySymbolTemplate]
  );

  const slashMatches = useMemo(() => {
    if (slashDismissed || isComposingRef.current) return [];
    if (!inputText.startsWith('/')) return [];
    if (/\s/.test(inputText)) return [];
    const needle = inputText.toLowerCase();
    return SLASH_COMMANDS.filter(
      (item) =>
        item.command.toLowerCase().startsWith(needle) ||
        item.label.toLowerCase().includes(needle.slice(1))
    );
  }, [inputText, slashDismissed]);

  const slashMenuOpen = slashMatches.length > 0;

  // 轻量不冲突快捷键（严格遵守 isVisible 后台守卫与高层弹窗隔离）
  useEffect(() => {
    if (!isVisible) return;
    const onGlobalKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || isComposingRef.current) return;

      const hasBlockingModal =
        drawerOpen ||
        Boolean(lightboxState.src || lightboxState.assetId) ||
        Boolean(flashcardDraft) ||
        Boolean(
          document.querySelector(
            '[role="dialog"][aria-modal="true"]:not([data-canvas-modal="true"])'
          )
        );
      if (hasBlockingModal) return;

      const isShiftM =
        (event.ctrlKey || event.metaKey) &&
        event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 'm';

      if (isShiftM) {
        event.preventDefault();
        event.stopPropagation();
        setSymbolBarOpen((prev) => !prev);
        return;
      }

      if (event.key !== 'Escape') return;

      if (editingMsgId !== null) {
        event.preventDefault();
        event.stopPropagation();
        setEditingMsgId(null);
        setEditingDraft('');
        return;
      }
      if (symbolBarOpen) {
        event.preventDefault();
        event.stopPropagation();
        setSymbolBarOpen(false);
        return;
      }
      if (slashMenuOpen) {
        event.preventDefault();
        event.stopPropagation();
        setSlashDismissed(true);
        return;
      }
      if (headerMenuOpen || gemMenuOpen) {
        event.preventDefault();
        event.stopPropagation();
        setHeaderMenuOpen(false);
        setGemMenuOpen(false);
        return;
      }
      if (activeCanvas) {
        event.preventDefault();
        event.stopPropagation();
        setActiveCanvas(null);
        setCanvasFullscreen(false);
      }
    };

    window.addEventListener('keydown', onGlobalKeyDown, true);
    return () => window.removeEventListener('keydown', onGlobalKeyDown, true);
  }, [
    activeCanvas,
    drawerOpen,
    editingMsgId,
    flashcardDraft,
    gemMenuOpen,
    headerMenuOpen,
    isVisible,
    lightboxState.assetId,
    lightboxState.src,
    slashMenuOpen,
    symbolBarOpen
  ]);

  const handleSelectSlashCommand = useCallback(
    (cmd: SlashCommandItem) => {
      setSlashDismissed(false);
      setSlashSelectedIndex(0);
      if (cmd.id === 'create') {
        setInputText('');
        if (onOpenStudio) onOpenStudio('create');
        else onOpenPluginManager?.();
        return;
      }
      if (cmd.id === 'taylor') {
        setInputText('');
        const target = WELCOME_AGENT_DEMOS.find(
          (d) => d.id === 'agent-canvas-taylor'
        );
        if (target) {
          handlePickAgentDemo(target);
        }
        return;
      }
      if (cmd.id === 'canvas') {
        setInputText('');
        const target = WELCOME_AGENT_DEMOS.find(
          (d) => d.id === 'agent-canvas-quadratic'
        );
        if (target) {
          handlePickAgentDemo(target);
        }
        return;
      }
      if (cmd.id === 'mistakes') {
        setInputText('');
        const target = WELCOME_AGENT_DEMOS.find(
          (d) => d.id === 'agent-review-taylor'
        );
        if (target) {
          handlePickAgentDemo(target);
        }
        return;
      }
      // /search 仅填入草稿由用户补充关键词发送
      setInputText('请联网检索关于 ');
      window.requestAnimationFrame(() => {
        focusElementIfDesktop(textareaRef.current, { preventScroll: true });
      });
    },
    [handlePickAgentDemo, onOpenPluginManager, onOpenStudio]
  );

  const handleOpenCanvas = useCallback((artifact: CanvasArtifactMeta) => {
    setActiveCanvas(artifact);
    setCanvasFullscreen(false);
  }, []);

  const handleOpenCanvasFullscreen = useCallback((artifact: CanvasArtifactMeta) => {
    setActiveCanvas(artifact);
    setCanvasFullscreen(true);
  }, []);

  const handleTextareaKeyDown = (
    event: React.KeyboardEvent<HTMLTextAreaElement>
  ) => {
    if (isComposingRef.current || event.nativeEvent.isComposing) return;
    if (slashMenuOpen) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setSlashDismissed(true);
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSlashSelectedIndex((prev) => (prev + 1) % slashMatches.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSlashSelectedIndex(
          (prev) => (prev - 1 + slashMatches.length) % slashMatches.length
        );
        return;
      }
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        const picked = slashMatches[slashSelectedIndex] ?? slashMatches[0];
        if (picked) handleSelectSlashCommand(picked);
        return;
      }
    }
    if (event.key !== 'Enter' || event.shiftKey) return;
    event.preventDefault();
    void handleSendMessage();
  };

  if (!isHydrated || !activeSession) {
    return (
      <main className="mx-auto flex w-full max-w-3xl min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3 sm:px-5 sm:py-4">
        <div className="h-11 animate-pulse rounded-2xl border border-ink/10 bg-surface/60" />
        <div className="flex flex-1 flex-col justify-center gap-3 rounded-2xl border border-ink/10 bg-surface/50 p-5 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-medium text-muted">
            <Loader2 className="h-4 w-4 animate-spin text-accent" />
            <span>正在从本地 IndexedDB 安全加载历史对话与题目资源…</span>
          </div>
          <div className="h-4 w-2/3 animate-pulse rounded bg-ink/10" />
          <div className="h-4 w-1/2 animate-pulse rounded bg-ink/10" />
        </div>
      </main>
    );
  }

  const showHeaderQuestionImageButton =
    activeSession.messages.length > 0 &&
    Boolean(firstQuestionImageTarget) &&
    (Boolean(examContext) || firstImageScrolledOut);

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 overflow-hidden">
      <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {/* 合并进 Inset Canvas 顶部的固定轻页眉 + 24px 指针穿透渐变遮罩 */}
      <div
        data-chat-sticky-header="true"
        className="relative z-20 w-full shrink-0 bg-canvas sm:rounded-t-[22px]"
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-1.5 border-b border-ink/[0.06] px-3 py-2 sm:px-5">
          <div className="flex min-w-0 items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <SubjectBadgePicker
                subjects={subjects}
                subjectId={activeSession.subjectId}
                fallbackSubject={activeSession.subject}
                allowUnclassified
                size="sm"
                onSelect={(nextSubjectId, nextBase) => {
                  onUpdateSessionSubject?.(
                    activeSession.id,
                    nextSubjectId,
                    nextBase
                  );
                }}
              />
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                className="flex min-w-0 flex-1 items-center gap-1 rounded-xl py-0.5 text-left transition-colors hover:text-accent"
                title="点击管理或切换历史会话"
              >
                <span className="truncate text-xs font-semibold text-ink sm:text-sm">
                  {activeSession.title}
                </span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" />
              </button>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {showHeaderQuestionImageButton && firstQuestionImageTarget && (
                <button
                  type="button"
                  onClick={() =>
                    setLightboxState({
                      src: firstQuestionImageTarget.src,
                      assetId: firstQuestionImageTarget.assetId
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-xl border border-accent/30 bg-accent-soft/75 px-2 py-1 text-[11px] font-semibold text-accent transition-colors hover:bg-accent-soft"
                  title="查看原题截图"
                >
                  <ImagePlus className="h-3.5 w-3.5 shrink-0" />
                  <span>查看题图</span>
                </button>
              )}

              {/* 桌面端轻量无框幽灵操作栏 */}
              <button
                type="button"
                onClick={() => void handleExportMarkdown()}
                disabled={activeSession.messages.length === 0}
                className="hidden items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-muted transition-colors hover:bg-surface hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 md:inline-flex"
                title="导出标准 Markdown（.md），适配 MDV 离线阅读"
              >
                <Download className="h-3.5 w-3.5 shrink-0" />
                <span className="whitespace-nowrap">导出</span>
              </button>

              {/* 解题辅导模式三档显式切换（温和引导 / 直接详解 / 严格防剧透） */}
              {activeSession.sessionKind !== 'creator' && (
                <div
                  role="radiogroup"
                  aria-label="解题辅导模式"
                  data-tutor-mode-switch="true"
                  className="inline-flex shrink-0 items-center rounded-lg border border-ink/10 bg-surface/75 p-0.5 text-[11px]"
                >
                  {TUTOR_GUIDANCE_MODE_OPTIONS.map((opt) => {
                    const active = tutorMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        data-tutor-mode-option={opt.id}
                        title={opt.description}
                        onClick={() => handleChangeTutorMode(opt.id)}
                        className={`rounded-md px-2 py-0.5 font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-canvas text-accent shadow-xs ring-1 ring-ink/[0.06]'
                            : 'text-muted hover:text-ink'
                        }`}
                      >
                        <span className="hidden sm:inline">{opt.label}</span>
                        <span className="sm:hidden">{opt.shortLabel}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Gem 导师下拉选择器 */}
              <div ref={gemMenuRef} className="relative">
                <button
                  type="button"
                  aria-haspopup="listbox"
                  aria-expanded={gemMenuOpen}
                  aria-label="切换 Gem 导师策略"
                  onClick={() => setGemMenuOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
                  title="切换当前 Gem 导师教学策略"
                >
                  <Sparkles className="h-3 w-3 shrink-0 text-accent" />
                  <span className="max-w-[92px] truncate sm:max-w-[132px]">
                    {activeGem?.name ?? '严格苏格拉底导师'}
                  </span>
                  <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
                </button>

                {gemMenuOpen && (
                  <div
                    style={{
                      backgroundColor:
                        'var(--card-bg, rgb(var(--color-canvas)))'
                    }}
                    className="sc-popover-enter absolute right-0 top-full z-30 mt-1.5 w-64 max-w-[calc(100vw-24px)] rounded-2xl border border-border p-1.5 shadow-xl"
                  >
                    <div className="px-2.5 py-1 text-[10px] font-semibold text-muted">
                      选择 Gem 导师策略（防剧透铁律恒生效）
                    </div>
                    <div
                      role="listbox"
                      aria-label="选择 Gem 导师策略"
                      className="max-h-56 space-y-0.5 overflow-y-auto"
                    >
                      {enabledGems.map((gem) => {
                        const isSelected = gem.id === activeGem?.id;
                        return (
                          <button
                            key={gem.id}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            onClick={() => {
                              onSelectGem?.(gem.id);
                              setGemMenuOpen(false);
                            }}
                            className={`flex w-full items-start gap-2 rounded-xl px-2.5 py-2 text-left transition-colors ${
                              isSelected
                                ? 'bg-accent-soft/85 text-accent'
                                : 'text-ink hover:bg-surface/80'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-xs font-semibold">
                                  {gem.name}
                                </span>
                                {gem.config.badge && (
                                  <span className="shrink-0 rounded bg-surface px-1 py-0.5 text-[9px] font-medium text-muted ring-1 ring-ink/10">
                                    {gem.config.badge}
                                  </span>
                                )}
                              </div>
                              {gem.description && (
                                <p className="mt-0.5 line-clamp-2 text-[10px] text-muted">
                                  {gem.description}
                                </p>
                              )}
                            </div>
                            {isSelected && (
                              <Check
                                aria-hidden="true"
                                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent"
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                    {onOpenPluginManager && (
                      <div className="mt-1 border-t border-ink/10 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setGemMenuOpen(false);
                            onOpenPluginManager();
                          }}
                          className="flex w-full items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-left text-[11px] font-semibold text-accent hover:bg-accent-soft/60"
                        >
                          <Puzzle className="h-3.5 w-3.5" />
                          <span>管理 Gem 与声明式插件…</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {onHandOffToAgent && (
                <button
                  type="button"
                  data-chat-handoff-agent="true"
                  disabled={activeSession.messages.length === 0}
                  onClick={() =>
                    onHandOffToAgent({
                      sessionId: activeSession.id,
                      sessionTitle: activeSession.title,
                      draftPrompt: `请读取我刚才的解题会话《${activeSession.title}》（sessionId: ${activeSession.id}），帮我提炼关键易错点并做成 2~3 张抽认卡，同时顺便排入近期复习待办。`
                    })
                  }
                  title="把当前解题会话交给个人管家：一键制抽认卡、记错题或排复习计划"
                  className="hidden items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-muted transition-colors hover:bg-accent-soft/75 hover:text-accent disabled:cursor-not-allowed disabled:opacity-40 md:inline-flex"
                >
                  <Sparkles className="h-3 w-3 shrink-0 text-accent" />
                  <span>转交管家</span>
                </button>
              )}

              {onChangeSearchConfig && (
                <button
                  type="button"
                  role="switch"
                  data-agent-tools-toggle="true"
                  aria-checked={searchConfig.agentToolsEnabled}
                  aria-label="切换 Agent 工具开关"
                  onClick={() =>
                    onChangeSearchConfig({
                      ...searchConfig,
                      agentToolsEnabled: !searchConfig.agentToolsEnabled
                    })
                  }
                  title="开启后 AI 可按需调用 10 个受控工具（检索真题/查错题/制卡/写笔记/记记忆/提议插件/交互组件/分屏 Canvas）"
                  className={`hidden items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium transition-colors md:inline-flex ${
                    searchConfig.agentToolsEnabled
                      ? 'text-ink hover:bg-surface'
                      : 'text-muted hover:bg-surface hover:text-ink'
                  }`}
                >
                  <Wrench
                    className={`h-3 w-3 shrink-0 ${
                      searchConfig.agentToolsEnabled ? 'text-accent' : 'text-muted'
                    }`}
                  />
                  <span>工具</span>
                  {searchConfig.agentToolsEnabled && (
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full bg-accent"
                    />
                  )}
                </button>
              )}

              {/* <768px 移动端轻菜单折叠（确保 375px 无挤压溢出，已移除重复 + 会话） */}
              <div ref={headerMenuRef} className="relative md:hidden">
                <button
                  type="button"
                  aria-label="更多会话操作"
                  aria-expanded={headerMenuOpen}
                  onClick={() => setHeaderMenuOpen((prev) => !prev)}
                  className="inline-flex h-7 items-center gap-1 rounded-xl border border-ink/15 bg-surface/80 px-2 text-xs font-semibold text-ink transition-colors hover:bg-surface"
                >
                  <span>⋯</span>
                </button>

                {headerMenuOpen && (
                  <div className="sc-popover-enter absolute right-0 top-full z-30 mt-1.5 w-44 rounded-xl border border-ink/15 bg-canvas p-1.5 shadow-lg">
                    <button
                      type="button"
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        setDrawerOpen(true);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink hover:bg-surface"
                    >
                      <Plus className="h-3.5 w-3.5 text-accent" />
                      <span>新建 / 切换会话</span>
                    </button>
                    <button
                      type="button"
                      disabled={activeSession.messages.length === 0}
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        void handleExportMarkdown();
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink hover:bg-surface disabled:opacity-40"
                    >
                      <Download className="h-3.5 w-3.5 text-accent" />
                      <span>导出 .md 笔记</span>
                    </button>
                    {onHandOffToAgent && (
                      <button
                        type="button"
                        data-chat-handoff-agent-mobile="true"
                        disabled={activeSession.messages.length === 0}
                        onClick={() => {
                          setHeaderMenuOpen(false);
                          onHandOffToAgent({
                            sessionId: activeSession.id,
                            sessionTitle: activeSession.title,
                            draftPrompt: `请读取我刚才的解题会话《${activeSession.title}》（sessionId: ${activeSession.id}），帮我提炼关键易错点并做成 2~3 张抽认卡，同时顺便排入近期复习待办。`
                          });
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink hover:bg-surface disabled:opacity-40"
                      >
                        <Sparkles className="h-3.5 w-3.5 text-accent" />
                        <span>转交管家制卡/排计划</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        onOpenSettings();
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink hover:bg-surface"
                    >
                      <Settings className="h-3.5 w-3.5 text-muted" />
                      <span>模型与设置</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 试卷上下文导航条合并入画布轻页眉 */}
          {examContext && (
            <ExamQuestionContextBar
              examSet={examContext.examSet}
              questions={examContext.questions}
              currentQuestion={examContext.currentQuestion}
              isSwitchingDisabled={isCompressingImage}
              onSelectQuestion={(targetQ) =>
                void openExamQuestion(examContext.examSet, targetQ)
              }
              onUpdateStatus={(st) => void handleUpdateExamQuestionStatus(st)}
              onBackToExamSet={() => onBackToExamSet?.(examContext.examSet.id)}
            />
          )}
        </div>

        {/* 24px 指针穿透渐变遮罩 */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-full h-6 bg-gradient-to-b from-canvas to-transparent"
        />
      </div>

      <div
        ref={messagesScrollRef}
        data-chat-scroll-container="true"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
      <main className="mx-auto flex min-h-full w-full max-w-3xl min-w-0 flex-col gap-3 px-3 pt-3 pb-6 sm:px-5 sm:pt-4 sm:pb-8">
        {/* 存储空间降级温和提示 */}
        {storageWarning && (
          <div className="flex items-start justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <p className="leading-relaxed">{storageWarning}</p>
            </div>
            <button
              type="button"
              aria-label="关闭存储提示"
              onClick={onDismissStorageWarning}
              className="shrink-0 rounded-lg p-0.5 text-amber-700 hover:bg-amber-500/15 dark:text-amber-300"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* 二级上下文自动压缩低调状态提示（原聊天记录完整保留） */}
        {compactedNotice && compactedNotice.sessionId === activeSession.id && (
          <div
            data-context-compacted-notice="true"
            role="status"
            className="flex items-center justify-between gap-2 rounded-xl border border-ink/10 bg-surface/65 px-3 py-1.5 text-[11px] text-muted"
          >
            <span>
              已自动压缩早期 {compactedNotice.coveredCount} 条上下文以节省 Token（原聊天记录完整保留，防剧透铁律恒生效）。
            </span>
            <button
              type="button"
              aria-label="关闭压缩提示"
              onClick={() => setCompactedNotice(null)}
              className="shrink-0 rounded p-0.5 hover:bg-ink/5 hover:text-ink"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}

        {/* 空会话欢迎态（若绑定了整卷单题则优先展示题目卡片 + 一键引导） */}
        {activeSession.messages.length === 0 ? (
          examContext ? (
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              <ExamQuestionStarterCard
                examSet={examContext.examSet}
                question={examContext.currentQuestion}
                disabled={isSendingAny || isCompressingImage}
                onStartGuidance={handleStartExamQuestionGuidance}
                onOpenLightbox={handleOpenLightbox}
              />
              {reviewSummary?.unlocked && (
                <PostSolveReviewCard
                  summary={reviewSummary}
                  hasMessages={false}
                  flashcardEnabled={flashcardEnabled}
                  onCreateFlashcard={handleCreateFlashcardFromReview}
                  onExportMarkdown={() => void handleExportMarkdown()}
                />
              )}
            </div>
          ) : (
          <section className="flex min-w-0 flex-1 flex-col justify-center gap-4 py-4">
            <div className="space-y-1 px-1 text-center">
              <h2 className="text-base font-bold text-ink sm:text-lg">
                今天想探索什么？
              </h2>
              <p className="text-xs text-muted">
                {demoMode ? '免 Key 演示已开启 · ' : ''}
                直接发题将严守防剧透分步引导；纯概念对比则直讲原理并按需展开分屏 Canvas。
              </p>
            </div>

            {/* 空白页 2×2 场景引导卡（高数防剧透 + 双学科官方 Canvas + 自由创造） */}
            <div
              data-starter-grid="true"
              className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
            >
              <button
                type="button"
                data-starter-card="solve"
                disabled={isSendingAny || isCompressingImage}
                onClick={() => handlePickSampleProblem(WELCOME_SAMPLE_PROBLEMS[0])}
                className="group flex min-w-0 flex-col gap-2 rounded-2xl border border-ink/10 bg-surface/65 p-4 text-left shadow-sm transition-all hover:border-accent/45 hover:bg-surface disabled:opacity-60"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                      <BookOpen className="h-4 w-4" />
                    </span>
                    <span className="rounded-md bg-ink/5 px-1.5 py-0.5 text-[10px] font-semibold text-muted">
                      高数
                    </span>
                  </div>
                  <span className="text-[11px] font-medium text-accent transition-transform group-hover:translate-x-0.5">
                    开始 →
                  </span>
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-ink">防剧透解题引导</h3>
                  <p className="text-xs leading-relaxed text-muted">
                    体验一道经典不定积分的分步思路点拨，严守防剧透与变式检测。
                  </p>
                </div>
              </button>

              <button
                type="button"
                data-starter-card="canvas-taylor"
                disabled={isSendingAny || isCompressingImage}
                onClick={() => {
                  const target = WELCOME_AGENT_DEMOS.find(
                    (d) => d.id === 'agent-canvas-taylor'
                  );
                  if (target) handlePickAgentDemo(target);
                }}
                className="group flex min-w-0 flex-col gap-2 rounded-2xl border border-accent/25 bg-accent-soft/35 p-4 text-left shadow-sm transition-all hover:border-accent/55 hover:bg-accent-soft/55 disabled:opacity-60"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-canvas text-accent ring-1 ring-inset ring-accent/20">
                      <Sparkles className="h-4 w-4" />
                    </span>
                    <span className="rounded-md bg-canvas/80 px-1.5 py-0.5 text-[10px] font-semibold text-accent ring-1 ring-inset ring-accent/20">
                      高数 · 可视化
                    </span>
                  </div>
                  <span className="text-[11px] font-medium text-accent transition-transform group-hover:translate-x-0.5">
                    演示 →
                  </span>
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-ink">
                    泰勒展开逐阶逼近（分屏 Canvas）
                  </h3>
                  <p className="text-xs leading-relaxed text-muted">
                    切换 sin x、eˣ 与 ln(1+x)，拖动阶数与探针观察截断误差与收敛边界。
                  </p>
                </div>
              </button>

              <button
                type="button"
                data-starter-card="canvas-quadratic"
                disabled={isSendingAny || isCompressingImage}
                onClick={() => {
                  const target = WELCOME_AGENT_DEMOS.find(
                    (d) => d.id === 'agent-canvas-quadratic'
                  );
                  if (target) handlePickAgentDemo(target);
                }}
                className="group flex min-w-0 flex-col gap-2 rounded-2xl border border-accent/25 bg-accent-soft/35 p-4 text-left shadow-sm transition-all hover:border-accent/55 hover:bg-accent-soft/55 disabled:opacity-60"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-canvas text-accent ring-1 ring-inset ring-accent/20">
                      <Sparkles className="h-4 w-4" />
                    </span>
                    <span className="rounded-md bg-canvas/80 px-1.5 py-0.5 text-[10px] font-semibold text-accent ring-1 ring-inset ring-accent/20">
                      线代 · 可视化
                    </span>
                  </div>
                  <span className="text-[11px] font-medium text-accent transition-transform group-hover:translate-x-0.5">
                    演示 →
                  </span>
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-ink">
                    正交变换法 vs 配方法（分屏 Canvas）
                  </h3>
                  <p className="text-xs leading-relaxed text-muted">
                    同屏拖动滑块对比椭圆刚体旋转（保形保角）与剪切畸变差异。
                  </p>
                </div>
              </button>

              <button
                type="button"
                data-starter-card="create-canvas"
                onClick={() => {
                  setSlashDismissed(true);
                  setInputText('/canvas ');
                  window.requestAnimationFrame(() => {
                    const el = textareaRef.current;
                    if (!el) return;
                    if (!focusElementIfDesktop(el, { preventScroll: true })) return;
                    const end = el.value.length;
                    el.setSelectionRange(end, end);
                  });
                  showToast(
                    '已填入 /canvas 草稿，直接描述你想定制的几何可视化或符号包即可。',
                    'emerald'
                  );
                }}
                className="group flex min-w-0 flex-col gap-2 rounded-2xl border border-ink/10 bg-surface/65 p-4 text-left shadow-sm transition-all hover:border-accent/45 hover:bg-surface"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                      <Puzzle className="h-4 w-4" />
                    </span>
                    <span className="rounded-md bg-ink/5 px-1.5 py-0.5 text-[10px] font-semibold text-muted">
                      创造
                    </span>
                  </div>
                  <span className="text-[11px] font-medium text-accent transition-transform group-hover:translate-x-0.5">
                    填入 →
                  </span>
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-ink">
                    自由创造 / 定制交互工具
                  </h3>
                  <p className="text-xs leading-relaxed text-muted">
                    填入 /canvas 草稿，按你的学习主题定制交互几何画布或专属符号包。
                  </p>
                </div>
              </button>
            </div>
          </section>
          )
        ) : (
          /* 对话消息流 */
          <section
            aria-label="解题对话记录"
            className="flex min-w-0 flex-1 flex-col gap-3 pb-2"
          >
            {(() => {
              const anchorMatched = Boolean(
                activeQuizState?.anchorMessageId &&
                  activeSession.messages.some(
                    (m) => m.id === activeQuizState.anchorMessageId
                  )
              );

              const quizTriggerDisabled =
                isQuizGeneratingForActive ||
                (isSendingAny && activeQuizState?.status !== 'ready');

              const renderQuizCardBlock = () =>
                activeQuizState ? (
                  <div ref={quizCardRef} className="min-w-0 w-full">
                    <VariantQuizCard
                      quizState={activeQuizState}
                      disabled={isSendingAny}
                      onSelectOption={handleSelectQuizOption}
                      onRetry={handleRetryVariantQuiz}
                      onManualCollect={handleManualCollectQuiz}
                    />
                  </div>
                ) : null;

              let lastAssistantMsgId: string | null = null;
              for (let i = activeSession.messages.length - 1; i >= 0; i -= 1) {
                if (activeSession.messages[i].role === 'assistant') {
                  lastAssistantMsgId = activeSession.messages[i].id;
                  break;
                }
              }

              return (
                <>
                  {activeSession.messages.map((msg) => {
                    if (activeStreamingDraft?.continuingMessageId === msg.id) {
                      return null;
                    }
                    const shouldRenderQuizAfter =
                      anchorMatched &&
                      activeQuizState?.anchorMessageId === msg.id;
                    const isFirstImgTarget = msg.id === firstImageMsgId;
                    const isLastAssistantMsg =
                      !activeStreamingDraft &&
                      msg.role === 'assistant' &&
                      msg.id === lastAssistantMsgId;
                    const sessionHasCompleted = activeSession.messages.some((m) =>
                      Boolean(m.readyForQuiz)
                    );
                    const isFastTrackActive = isFastTrackGemId(
                      activeGem?.id ?? BUILTIN_GEM_IDS.SOCRATIC
                    );
                    const canUnlockFullSolution =
                      isLastAssistantMsg &&
                      !isFastTrackActive &&
                      activeSession.sessionKind !== 'creator' &&
                      !sessionHasCompleted &&
                      !msg.isRemedial &&
                      !msg.fullSolutionUnlocked &&
                      !msg.stopped;

                    const msgNode = (
                      <ChatMessageItem
                        msg={msg}
                        isRagExpanded={Boolean(expandedRagMsgIds[msg.id])}
                        isCopied={copiedMsgId === msg.id}
                        isLastAssistantMessage={isLastAssistantMsg}
                        isRegenerateDisabled={isSendingAny || isCompressingImage}
                        isEditDisabled={isSendingAny || isCompressingImage}
                        isActionDisabled={isSendingAny || isCompressingImage}
                        canUnlockFullSolution={canUnlockFullSolution}
                        defaultGemName={activeGem?.name ?? '严格苏格拉底导师'}
                        isEditing={editingMsgId === msg.id}
                        editingDraft={editingMsgId === msg.id ? editingDraft : ''}
                        quizReady={activeQuizState?.status === 'ready'}
                        isQuizGenerating={isQuizGeneratingForActive}
                        isQuizTriggerDisabled={quizTriggerDisabled}
                        flashcardEnabled={flashcardEnabled}
                        demoMode={demoMode}
                        enabledWidgets={enabledWidgets}
                        activeCanvasArtifactId={activeCanvas?.artifactId ?? null}
                        activeCanvasKey={activeCanvas?.instanceKey ?? null}
                        onInsertLatexFromWidget={handleInsertLatexFromWidget}
                        onSendPromptFromWidget={handleSendPromptFromWidget}
                        onOpenCanvas={handleOpenCanvas}
                        onOpenCanvasFullscreen={handleOpenCanvasFullscreen}
                        onToggleRagExpand={handleToggleRagExpand}
                        onOpenLightbox={handleOpenLightbox}
                        onCopyMessage={handleCopyMessageCb}
                        onManualCollectMessage={handleManualCollectMessage}
                        onCreateFlashcard={handleCreateFlashcardFromMessage}
                        onAddMessageToTodo={(m) => void handleAddMessageToTodo(m)}
                        onRegenerateAssistantMessage={handleRegenerateAssistantMessage}
                        onContinueInterruptedMessage={(m) =>
                          void handleContinueInterruptedMessage(m)
                        }
                        onUnlockFullSolution={
                          tutorMode === 'direct'
                            ? undefined
                            : handleUnlockFullSolution
                        }
                        onStartEditUserMessage={handleStartEditUserMessage}
                        onChangeEditingDraft={setEditingDraft}
                        onCancelEditUserMessage={handleCancelEditUserMessage}
                        onConfirmEditUserMessage={handleConfirmEditUserMessage}
                        onTriggerVariantQuiz={handleTriggerVariantQuizCb}
                        onNavigateTab={onNavigateTab}
                        onUndoToolAction={(mId, entry) =>
                          void handleUndoToolAction(mId, entry)
                        }
                        onConfirmPluginInstall={(mId, entry) =>
                          void handleConfirmPluginInstall(mId, entry)
                        }
                        onDismissPluginInstall={handleDismissPluginInstall}
                      />
                    );

                    return (
                      <React.Fragment key={msg.id}>
                        {isFirstImgTarget ? (
                          <div ref={firstImageMsgWrapperRef} className="min-w-0">
                            {msgNode}
                          </div>
                        ) : (
                          msgNode
                        )}
                        {shouldRenderQuizAfter && renderQuizCardBlock()}
                      </React.Fragment>
                    );
                  })}

                  {/* 兜底：若 anchorMessageId 未命中已有消息，则在末尾渲染变式题卡片 */}
                  {!anchorMatched && renderQuizCardBlock()}
                  {/* 实时流式 AI 气泡（RAG 溯源条即时挂载于气泡上方，流式期间隐藏内部标记与操作栏） */}
                  {activeStreamingDraft && (() => {
                    const safeStreamText = sanitizeStreamingAssistantText(
                      activeStreamingDraft.rawText
                    );
                    const streamCitations = activeStreamingDraft.ragCitations ?? [];
                    const streamVerifyBadge = getMathVerificationBadgeMeta(
                      activeStreamingDraft.toolTrace
                    );
                    return (
                      <div className="flex min-w-0 flex-col items-start gap-1.5">
                        {activeStreamingDraft.toolTrace &&
                          activeStreamingDraft.toolTrace.length > 0 && (
                            <AgentToolTraceCard
                              msgId={activeStreamingDraft.id}
                              toolTrace={activeStreamingDraft.toolTrace}
                              onNavigateTab={onNavigateTab}
                            />
                          )}
                        {activeStreamingDraft.toolTrace?.some((t) => Boolean(t.widgetRender)) && (
                          <div
                            data-widget-streaming-placeholder="true"
                            className="flex w-full max-w-[95%] items-center gap-2 rounded-2xl border border-ink/10 bg-surface/70 px-3.5 py-2.5 text-xs text-muted sm:max-w-[88%]"
                          >
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                            <span>交互组件准备中…</span>
                          </div>
                        )}
                        <RagCitationsBar
                          msgId={activeStreamingDraft.id}
                          ragCitations={streamCitations}
                          isExpanded={Boolean(
                            expandedRagMsgIds[activeStreamingDraft.id]
                          )}
                          onToggleExpand={handleToggleRagExpand}
                        />
                        <div className="min-w-0 w-full py-1.5">
                          <div className="mb-1.5 flex flex-wrap items-center gap-2">
                            <span
                              data-assistant-gem-label="true"
                              className="inline-flex items-center gap-1.5 text-xs font-medium text-muted"
                            >
                              <span
                                aria-hidden="true"
                                className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent"
                              />
                              <span>
                                {activeStreamingDraft.gemName ||
                                  activeGem?.name ||
                                  '严格苏格拉底导师'}
                              </span>
                            </span>
                            {activeStreamingDraft.isRemedial && (
                              <span className="rounded-md bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-300">
                                定向纠偏
                              </span>
                            )}
                            {streamVerifyBadge && (
                              <span
                                data-math-verify-badge={
                                  streamVerifyBadge.verified ? 'verified' : 'mismatch'
                                }
                                title={streamVerifyBadge.tooltip}
                                className={
                                  streamVerifyBadge.verified
                                    ? 'rounded-md bg-[var(--success-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--success)]'
                                    : 'rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-300'
                                }
                              >
                                {streamVerifyBadge.verified
                                  ? '数值验算通过'
                                  : '数值验算发现偏差'}
                              </span>
                            )}
                            <span className="inline-flex items-center gap-1 text-[11px] text-muted">
                              <Loader2 className="h-3 w-3 animate-spin text-accent" />
                              生成中
                            </span>
                          </div>

                          {activeStreamingDraft.reasoningText &&
                            activeStreamingDraft.reasoningText.trim().length > 0 && (
                              <div data-reasoning-panel="true" className="mb-2">
                                <button
                                  type="button"
                                  aria-expanded={streamReasoningOpen}
                                  onClick={() =>
                                    setStreamReasoningOpen((prev) => !prev)
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-ink/10 bg-canvas/80 px-2.5 py-1 text-[11px] font-medium text-muted transition-colors hover:border-accent/35 hover:text-ink"
                                >
                                  <Brain className="h-3.5 w-3.5 shrink-0 text-accent" />
                                  <span>思考过程（默认折叠防剧透）</span>
                                  <ChevronDown
                                    className={`h-3 w-3 shrink-0 transition-transform duration-200 ${
                                      streamReasoningOpen ? 'rotate-180' : 'rotate-0'
                                    }`}
                                  />
                                </button>
                                <div
                                  className="sc-collapse"
                                  data-open={streamReasoningOpen ? 'true' : 'false'}
                                  aria-hidden={!streamReasoningOpen}
                                >
                                  <div className="sc-collapse-inner">
                                    <div className="mt-1.5 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-xl border border-ink/10 bg-canvas/75 px-3 py-2 text-[11px] leading-relaxed text-muted">
                                      {activeStreamingDraft.reasoningText}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            )}

                          {safeStreamText ? (
                            <div>
                              <MathMarkdown
                                content={safeStreamText}
                                isStreaming
                              />
                              <span
                                aria-hidden="true"
                                className="mt-1 inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-accent/80 align-middle"
                              />
                            </div>
                          ) : (
                            <div className="flex items-center gap-2 py-1 text-xs text-muted">
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                              <span>
                                {activeStreamingDraft.isRemedial
                                  ? '正在针对所选误区生成定向纠偏…'
                                  : '正在构思下一步防剧透引导…'}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </>
              );
            })()}

            {/* 错误重试提示卡（仅当前会话可见） */}
            {activeError && (
              <div
                role="alert"
                className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-800 shadow-sm dark:text-rose-200"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-rose-900 dark:text-rose-100">本次请求未能完成</p>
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
                          className="inline-flex items-center gap-1 rounded-xl border border-rose-500/30 bg-canvas px-3 py-1.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-500/10 dark:text-rose-300"
                        >
                          打开设置检查模型
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {reviewSummary?.unlocked && (
              <PostSolveReviewCard
                summary={reviewSummary}
                hasMessages={activeSession.messages.length > 0}
                flashcardEnabled={flashcardEnabled}
                onCreateFlashcard={handleCreateFlashcardFromReview}
                onExportMarkdown={() => void handleExportMarkdown()}
              />
            )}

            <div ref={messagesEndRef} />
          </section>
        )}
      </main>
      </div>

      {/* 底部悬浮输入栏 + 24px 透明渐变羽化遮罩（防止正文被底栏硬裁切） */}
      <footer className="relative z-20 w-full shrink-0 bg-canvas sm:rounded-b-[var(--radius-canvas,22px)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 -top-6 h-6 bg-gradient-to-t from-canvas via-canvas/85 to-transparent"
        />
        <div className="safe-bottom relative mx-auto w-full max-w-3xl space-y-2 px-3 pt-1.5 sm:px-5">
          {/* 用户上滑浏览历史时，居中浮现紧凑圆形「回到底部」按钮（不遮挡右侧正文句尾） */}
          {showScrollToBottom && activeSession.messages.length > 0 && (
            <div className="pointer-events-none absolute left-1/2 -top-10 z-20 -translate-x-1/2">
              <button
                type="button"
                data-scroll-to-bottom-btn="true"
                aria-label="回到底部"
                title="回到底部"
                onClick={handleScrollToBottomClick}
                className="pointer-events-auto relative inline-flex h-8 w-8 items-center justify-center rounded-full border border-border bg-canvas/95 text-muted shadow-md backdrop-blur transition-all hover:border-accent/45 hover:text-accent"
              >
                <ArrowDown className="h-4 w-4" />
                {isActiveSessionSending && (
                  <span
                    aria-hidden="true"
                    className="absolute right-0.5 top-0.5 h-2 w-2 animate-pulse rounded-full bg-accent"
                  />
                )}
              </button>
            </div>
          )}
          {/* 错题本收录轻提示 */}
          {toastNotice && (
            <div
              role="status"
              aria-live="polite"
              className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium ${
                toastNotice.tone === 'emerald'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300'
              }`}
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <CheckCircle2
                  className={`h-3.5 w-3.5 shrink-0 ${
                    toastNotice.tone === 'emerald'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                />
                <span className="truncate">{toastNotice.text}</span>
              </div>
              <button
                type="button"
                aria-label="关闭收录提示"
                onClick={() => setToastNotice(null)}
                className="shrink-0 rounded p-0.5 opacity-70 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* 按需浮现的轻量解题动作条（直接详解模式下自动隐藏防剧透逃生按钮，仅保留变式检测） */}
          {activeSession.messages.length > 0 &&
            activeSession.sessionKind !== 'creator' &&
            (tutorMode !== 'direct' || hasAssistantReply) && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {tutorMode !== 'direct' && (
                  <>
                    <button
                      type="button"
                      disabled={escapeButtonsDisabled}
                      onClick={() => handleQuickAction('STRONG_HINT')}
                      title="获取当前步骤方法名与起手变形（不剧透答案）"
                      className="inline-flex items-center gap-1 rounded-full bg-surface/85 px-2.5 py-1 text-xs font-medium text-ink/80 transition-colors hover:bg-accent-soft hover:text-accent disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Lightbulb className="h-3.5 w-3.5 shrink-0 text-amber-600/85 dark:text-amber-400" />
                      <span>给个强提示</span>
                    </button>

                    <button
                      type="button"
                      disabled={escapeButtonsDisabled}
                      onClick={() => handleQuickAction('SHOW_STEP')}
                      title="仅演示当前卡住的这一步，随后把下一步交给你"
                      className="inline-flex items-center gap-1 rounded-full bg-surface/85 px-2.5 py-1 text-xs font-medium text-ink/80 transition-colors hover:bg-accent-soft hover:text-accent disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <StepForward className="h-3.5 w-3.5 shrink-0 text-muted" />
                      <span>看当前步解析</span>
                    </button>
                  </>
                )}

                {hasAssistantReply && (
                  <button
                    type="button"
                    disabled={
                      isQuizGeneratingForActive ||
                      isCompressingImage ||
                      (isSendingAny && activeQuizState?.status !== 'ready')
                    }
                    onClick={() => void handleTriggerVariantQuiz()}
                    title="主动结束本题引导，生成一道同考点变式单选题检验掌握情况"
                    className="inline-flex items-center gap-1 rounded-full bg-accent-soft/75 px-2.5 py-1 text-xs font-medium text-accent transition-colors hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {isQuizGeneratingForActive ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
                    ) : (
                      <ClipboardCheck className="h-3.5 w-3.5 shrink-0 text-accent" />
                    )}
                    <span>完成本题 · 变式检测</span>
                  </button>
                )}
              </div>

              {sendingSessionId && sendingSessionId !== activeSession.id && (
                <span className="text-[11px] font-medium text-accent">
                  另一会话正在生成回复…
                </span>
              )}
            </div>
          )}

          {/* 拖拽/粘贴 PDF 一键导流提示条 */}
          {pendingPdfHint && (
            <div
              data-pdf-drop-banner="true"
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/30 bg-accent-soft/75 px-3 py-2 text-xs text-ink"
            >
              <div className="flex min-w-0 items-center gap-2">
                <FileUp className="h-4 w-4 shrink-0 text-accent" />
                <span className="truncate">
                  检测到 PDF 试卷「{pendingPdfHint.name}」，可前往框选切题台逐题裁切导入。
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  data-pdf-drop-jump-btn="true"
                  onClick={() => {
                    const file = pendingPdfHint;
                    setPendingPdfHint(null);
                    onOpenPdfInCropWorkbench?.(file);
                  }}
                  className="rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-accent-hover"
                >
                  前往 PDF 框选切题台 →
                </button>
                <button
                  type="button"
                  aria-label="关闭 PDF 提示"
                  onClick={() => setPendingPdfHint(null)}
                  className="rounded p-0.5 text-muted hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* 贴图/压缩错误轻提示 */}
          {composerNotice && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-700 dark:text-rose-300">
              <span className="min-w-0 truncate">{composerNotice}</span>
              <button
                type="button"
                aria-label="关闭提示"
                onClick={() => setComposerNotice(null)}
                className="shrink-0 rounded p-0.5 hover:bg-rose-500/15"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* 待发压缩图片预览条 */}
          {(isCompressingImage || pendingImage) && (
            <div className="flex items-center gap-2.5 rounded-xl border border-ink/10 bg-surface p-2">
              {isCompressingImage ? (
                <div className="flex items-center gap-2 px-1 py-1 text-xs text-muted">
                  <Loader2 className="h-4 w-4 animate-spin text-accent" />
                  <span>正在白底压缩题目截图…</span>
                </div>
              ) : (
                pendingImage && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setLightboxState({
                          src: pendingImage.dataUrl,
                          assetId: null
                        })
                      }
                      className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-ink/15 bg-white"
                      title="点击放大预览待发截图"
                    >
                      <img
                        src={pendingImage.dataUrl}
                        alt="待发送题目截图缩略图"
                        className="h-full w-full object-cover"
                      />
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-ink">
                        已就绪 · 可直接点发送或补充说明
                      </p>
                      <p className="text-[11px] text-muted">
                        {pendingImage.width > 0 && pendingImage.height > 0
                          ? `${pendingImage.width}×${pendingImage.height} · `
                          : ''}
                        约 {formatByteSize(pendingImage.compressedBytes)}
                        {pendingImage.passthrough ? '（原图无损保留）' : '（JPEG 智能压缩）'}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label="移除待发送图片"
                      onClick={() => setPendingImage(null)}
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-rose-500/10 hover:text-rose-600"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </>
                )
              )}
            </div>
          )}

          {/* Bundle 快捷指令（全局最多 8 条，375px 单行横滑，点击仅作为普通 user 消息发送） */}
          {quickCommands.length > 0 && (
            <div
              data-bundle-quick-commands="true"
              className="flex items-center gap-1.5 overflow-x-auto pb-0.5"
            >
              {quickCommands.slice(0, 8).map((cmd) => (
                <button
                  key={cmd.id}
                  type="button"
                  disabled={isSendingAny || isCompressingImage}
                  onClick={() => handleRunQuickCommand(cmd.text)}
                  title={`${cmd.bundleName}：${cmd.text}`}
                  className="shrink-0 whitespace-nowrap rounded-full border border-accent/25 bg-accent-soft/60 px-2.5 py-1 text-[11px] font-medium text-accent transition-colors hover:border-accent/55 hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {cmd.text}
                </button>
              ))}
            </div>
          )}

          {/* / 斜杠命令弹层（防中文 IME 合成态误触） */}
          {slashMenuOpen && (
            <div
              role="listbox"
              aria-label="快捷斜杠命令"
              data-slash-menu="true"
              className="sc-popover-enter rounded-2xl border border-ink/15 bg-canvas p-1.5 shadow-xl"
            >
              {slashMatches.map((item, idx) => {
                const active = idx === slashSelectedIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    data-slash-option={item.id}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleSelectSlashCommand(item)}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs transition-colors ${
                      active
                        ? 'bg-accent-soft text-accent'
                        : 'text-ink hover:bg-surface'
                    }`}
                  >
                    <div className="min-w-0">
                      <span className="font-mono font-bold text-accent">
                        {item.command}
                      </span>
                      <span className="ml-2 font-semibold">{item.label}</span>
                      <p className="mt-0.5 truncate text-[10px] text-muted">
                        {item.description}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* 懒加载 MathLive 所见即所得公式编辑浮层 */}
          {symbolBarOpen && (
            <React.Suspense
              fallback={
                <div className="flex items-center gap-2 rounded-2xl border border-ink/15 bg-canvas px-3 py-2.5 text-xs text-muted shadow-sm">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                  <span>正在加载 MathLive 公式编辑器…</span>
                </div>
              }
            >
              <LazyMathLivePopover
                open={symbolBarOpen}
                disabled={isSendingAny}
                defaultTab={activeSession?.subject === 'linalg' ? 'linalg' : 'calculus'}
                extraGroups={extraSymbolGroups}
                onInsertLatex={handleInsertLatexFromWidget}
                onFallbackInsertTemplate={handleInsertSymbolTemplate}
                onClose={() => setSymbolBarOpen(false)}
              />
            </React.Suspense>
          )}

          {/* 上文下键两层全宽主输入卡片（消除多行输入左右留白，支持拖拽图片高亮） */}
          <div
            data-composer-card="true"
            onDragEnter={handleComposerDragEnter}
            onDragOver={handleComposerDragOver}
            onDragLeave={handleComposerDragLeave}
            onDrop={handleComposerDrop}
            className={`sc-composer-elevated flex flex-col rounded-2xl border transition-all ${
              isDragOverComposer
                ? 'border-dashed border-accent bg-accent-soft/35 ring-2 ring-accent/20'
                : 'border-border bg-canvas focus-within:border-accent/55 focus-within:ring-2 focus-within:ring-accent/10'
            }`}
          >
            {/* 卡内嵌 KaTeX 实时预览条（MathLive 打开时自动隐藏，不干涉外侧提示条与弹窗） */}
            {composerFormulaPreview && (
              <div
                data-composer-katex-preview="true"
                className="flex max-h-[64px] items-start gap-2 overflow-y-auto rounded-t-2xl border-b border-ink/10 bg-canvas/75 px-3 py-1.5"
              >
                <span className="mt-0.5 shrink-0 rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold leading-none text-accent">
                  公式预览
                </span>
                {!katexPreviewCollapsed ? (
                  <div className="min-w-0 flex-1 overflow-x-auto text-xs leading-6 text-ink">
                    {composerFormulaPreview.map((token, idx) =>
                      token.type === 'math' ? (
                        <span
                          key={idx}
                          className="mx-0.5 inline-block align-middle"
                          dangerouslySetInnerHTML={{ __html: token.value }}
                        />
                      ) : (
                        <span key={idx}>{token.value}</span>
                      )
                    )}
                  </div>
                ) : (
                  <span className="min-w-0 flex-1 truncate pt-0.5 text-[11px] text-muted">
                    已折叠实时公式预览
                  </span>
                )}
                <button
                  type="button"
                  aria-label={katexPreviewCollapsed ? '展开公式预览' : '折叠公式预览'}
                  onClick={() => setKatexPreviewCollapsed((prev) => !prev)}
                  className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-ink/5 hover:text-ink"
                >
                  {katexPreviewCollapsed ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronUp className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileInputChange}
              className="hidden"
            />

            <textarea
              ref={textareaRef}
              rows={1}
              value={inputText}
              onChange={(e) => {
                setSlashDismissed(false);
                setSlashSelectedIndex(0);
                setInputText(e.target.value);
              }}
              onPaste={handleTextareaPaste}
              onKeyDown={handleTextareaKeyDown}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={(e) => {
                isComposingRef.current = false;
                const queued = pendingSymbolTemplateRef.current;
                pendingSymbolTemplateRef.current = null;
                if (queued) {
                  const committedValue = e.currentTarget.value;
                  const selStart =
                    e.currentTarget.selectionStart ?? committedValue.length;
                  const selEnd = e.currentTarget.selectionEnd ?? selStart;
                  window.requestAnimationFrame(() => {
                    const { nextValue, nextSelectionStart, nextSelectionEnd } =
                      computeMathTemplateInsertion(
                        committedValue,
                        selStart,
                        selEnd,
                        queued
                      );
                    setInputText(nextValue);
                    window.requestAnimationFrame(() => {
                      const target = textareaRef.current;
                      if (!target) return;
                      if (
                        document.activeElement === target ||
                        focusElementIfDesktop(target, { preventScroll: true })
                      ) {
                        target.setSelectionRange(nextSelectionStart, nextSelectionEnd);
                      }
                    });
                  });
                }
              }}
              placeholder="输入题目、思路，或输入 / 呼出快捷命令…"
              className="max-h-[180px] min-h-[40px] w-full resize-none overflow-y-auto bg-transparent px-4 pt-3 pb-1 text-sm leading-6 text-ink placeholder:text-muted/70 focus:outline-none"
            />

            <div className="flex items-center justify-between gap-2 px-3 pt-1 pb-2.5">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="上传题目截图"
                  title="上传题目图片（支持 Ctrl+V 粘贴截图或拖拽入框）"
                  disabled={isCompressingImage || isSendingAny}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-muted transition-colors hover:bg-ink/5 hover:text-accent disabled:cursor-not-allowed disabled:opacity-45 sm:h-9 sm:w-9"
                >
                  <ImagePlus className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  data-mathlive-trigger="true"
                  tabIndex={-1}
                  aria-label={symbolBarOpen ? '收起公式编辑器' : '打开公式编辑器'}
                  aria-expanded={symbolBarOpen}
                  title={
                    symbolBarOpen
                      ? '收起公式编辑器（Ctrl+Shift+M）'
                      : '打开 MathLive 所见即所得公式编辑器（Ctrl+Shift+M）'
                  }
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleToggleSymbolBar}
                  className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors sm:h-9 sm:w-9 ${
                    symbolBarOpen
                      ? 'bg-accent-soft text-accent'
                      : 'text-muted hover:bg-ink/5 hover:text-accent'
                  }`}
                >
                  <Sigma className="h-4 w-4" />
                </button>
              </div>

              {showStopButton ? (
                <button
                  type="button"
                  aria-label="停止生成"
                  onClick={() => abortActiveRequest('user_stop')}
                  className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-rose-700 sm:h-9"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span className="whitespace-nowrap">停止</span>
                </button>
              ) : (
                <button
                  type="button"
                  aria-label="发送消息"
                  disabled={!canSend}
                  onClick={() => void handleSendMessage()}
                  className="sc-btn-primary inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl shadow-sm disabled:cursor-not-allowed sm:h-9 sm:w-9"
                >
                  {isActiveSessionSending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      </footer>

      <SessionDrawer
        open={drawerOpen}
        sessions={sessions}
        activeSessionId={activeSession.id}
        sendingSessionId={sendingSessionId}
        onSelectSession={(id) => {
          onSelectSession(id);
          setComposerNotice(null);
        }}
        onCreateSession={(params) => {
          onCreateSession(params);
          setPendingImage(null);
          setComposerNotice(null);
        }}
        onRenameSession={onRenameSession}
        onDeleteSession={onDeleteSession}
        onClose={() => setDrawerOpen(false)}
      />

      <ImageLightbox
        src={lightboxState.src}
        assetId={lightboxState.assetId}
        onClose={() => setLightboxState({ src: null, assetId: null })}
      />

      <FlashcardCreateModal
        open={Boolean(flashcardDraft)}
        modelConfig={settings.modelConfig}
        initialSubject={flashcardDraft?.subject}
        initialFront={flashcardDraft?.front}
        initialBack={flashcardDraft?.back}
        initialTags={flashcardDraft?.tags}
        sourceSessionId={flashcardDraft?.sourceSessionId}
        sourceSessionTitle={flashcardDraft?.sourceSessionTitle}
        sourceMessageId={flashcardDraft?.sourceMessageId}
        extraSymbolGroups={extraSymbolGroups}
        onCreated={(created) => {
          if (created.length > 0) {
            onStorageMutated?.();
            showToast(`已制成 ${created.length} 张抽认卡，可在「抽认卡」页复习`, 'emerald');
          }
        }}
        onClose={() => setFlashcardDraft(null)}
      />
      </div>

      {/* 按需展开的右侧分屏 Canvas（桌面右分屏 / 手机抽屉） */}
      {activeCanvas && (
        <React.Suspense
          fallback={
            <div className="hidden items-center justify-center gap-2 border-l border-ink/10 bg-canvas text-xs text-muted lg:flex lg:w-[44%] lg:min-w-[360px]">
              <Loader2 className="h-4 w-4 animate-spin text-accent" />
              <span>正在加载分屏 Canvas…</span>
            </div>
          }
        >
          <LazyCanvasSplitPane
            artifact={activeCanvas}
            fullscreen={canvasFullscreen}
            demoMode={demoMode}
            onToggleFullscreen={() => setCanvasFullscreen((prev) => !prev)}
            onClose={() => {
              if (!isVisibleRef.current) return;
              setActiveCanvas(null);
              setCanvasFullscreen(false);
            }}
            onInsertLatex={handleInsertLatexFromWidget}
            onSendPrompt={handleSendPromptFromWidget}
          />
        </React.Suspense>
      )}
    </div>
  );
};
