import { getAssetAsDataUrl } from '../../lib/db/assets';
import { db, type SessionRecord } from '../../lib/db/database';
import { ensureDexieReady } from '../../lib/db/migration';
import {
  QUIZ_OPTION_KEYS,
  type QuizOptionKey,
  type VariantQuiz
} from '../../lib/prompts/quiz';
import {
  DEFAULT_IMAGE_ONLY_PROMPT,
  SOCRATIC_ACTION_TAGS,
  stripReadyForQuizTag
} from '../../lib/prompts/socratic';
import type {
  AgentToolName,
  AgentToolStatus,
  AgentToolTraceEntry,
  CanvasArtifactMeta,
  MathVerificationMeta,
  PendingPluginInstallMeta,
  ToolUndoAction,
  ToolViewAction,
  WidgetRenderMeta
} from '../../types/agent';
import { UNCLASSIFIED_SUBJECT_ID } from '../../lib/subjects/subjectStorage';
import type { ChatMessage, ChatMessageContentPart } from '../../services/llm';
import type { SubjectType } from '../../types/rag';

export const CHAT_SESSIONS_STORAGE_KEY = 'socraticcalc_chat_sessions_v1';
export const CHAT_ACTIVE_SESSION_KEY = 'socraticcalc_active_session_id_v1';
export const DEFAULT_UNCLASSIFIED_TITLE = '新对话';

export type SocraticActionType =
  | 'STRONG_HINT'
  | 'SHOW_STEP'
  | 'UNLOCK_FULL_SOLUTION';

/** 持久化在对话气泡与会话上下文中的防剧透真题溯源快照 */
export interface StoredRagCitation {
  chunkId: string;
  docId: string;
  docTitle: string;
  sourceFile: string;
  chunkTitle: string;
  year?: string;
  score: number;
  breakdown: {
    lexicalScore: number;
    mathScore: number;
    tagScore: number;
  };
  hintSummary: string;
  matchedOperators: string[];
  matchedTags: string[];
  matchedTerms: string[];
}

export interface StoredChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  reasoning?: string;
  assetId?: string;
  imageDataUrl?: string;
  imageEvicted?: boolean;
  actionType?: SocraticActionType;
  readyForQuiz?: boolean;
  fullSolutionUnlocked?: boolean;
  isDemo?: boolean;
  isRemedial?: boolean;
  /** 生成该条回复时使用的 Gem 导师名称 */
  gemName?: string;
  stopped?: boolean;
  interrupted?: 'stopped' | 'network' | 'timeout';
  interruptedMessage?: string;
  manualCollected?: boolean;
  ragCitations?: StoredRagCitation[];
  toolTrace?: AgentToolTraceEntry[];
  createdAt: string;
}

export interface StoredVariantQuizState {
  status: 'loading' | 'ready' | 'error';
  anchorMessageId?: string;
  quiz?: VariantQuiz;
  selectedOption?: QuizOptionKey;
  errorMessage?: string;
  autoMistakeSaved?: boolean;
  manualCollected?: boolean;
  isDemo?: boolean;
  updatedAt: string;
}

export interface ChatSession {
  id: string;
  title: string;
  subject: SubjectType;
  /** 可选指向统一学科注册表中的自定义学科 ID */
  subjectId?: string;
  /** 是否已归档（默认隐藏于主列表，可切换仅看已归档查看/恢复） */
  archived?: boolean;
  /** 会话类型：普通学习或创造工坊 Builder 会话 */
  sessionKind?: 'study' | 'creator';
  messages: StoredChatMessage[];
  quizState?: StoredVariantQuizState;
  ragContext?: StoredRagCitation[];
  relatedExamTitle?: string;
  examSetId?: string;
  questionId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface LoadedChatState {
  sessions: ChatSession[];
  activeSessionId: string;
}

export interface SaveSessionsResult {
  ok: boolean;
  evictedOldImages: boolean;
  errorMessage?: string;
}

export const SUBJECT_LABELS: Record<
  SubjectType,
  { full: string; short: string; defaultTitle: string }
> = {
  calculus: {
    full: '高等数学',
    short: '高数',
    defaultTitle: '高等数学 · 新题引导'
  },
  linalg: {
    full: '线性代数',
    short: '线代',
    defaultTitle: '线性代数 · 新题引导'
  }
};

export function generateChatId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function createChatSession(params?: {
  title?: string;
  subject?: SubjectType;
  subjectId?: string;
  archived?: boolean;
  sessionKind?: 'study' | 'creator';
  examSetId?: string;
  questionId?: string;
}): ChatSession {
  const hasExplicitSubject = params?.subject !== undefined;
  const trimmedSubjectId = params?.subjectId?.trim();
  const isUnclassified =
    trimmedSubjectId === UNCLASSIFIED_SUBJECT_ID ||
    (!hasExplicitSubject && !trimmedSubjectId);
  const subject: SubjectType = params?.subject === 'linalg' ? 'linalg' : 'calculus';
  const subjectId = isUnclassified
    ? UNCLASSIFIED_SUBJECT_ID
    : trimmedSubjectId || subject;
  const trimmedTitle = params?.title?.trim();
  const now = new Date().toISOString();

  return {
    id: generateChatId('sess'),
    title:
      trimmedTitle ||
      (isUnclassified
        ? DEFAULT_UNCLASSIFIED_TITLE
        : SUBJECT_LABELS[subject].defaultTitle),
    subject,
    subjectId,
    archived: params?.archived === true ? true : undefined,
    sessionKind: params?.sessionKind === 'creator' ? 'creator' : undefined,
    messages: [],
    examSetId: params?.examSetId?.trim() || undefined,
    questionId: params?.questionId?.trim() || undefined,
    createdAt: now,
    updatedAt: now
  };
}

export function formatRelatedExamTitle(
  citation: Pick<StoredRagCitation, 'docTitle' | 'chunkTitle'>
): string {
  const docTitle = citation.docTitle.trim();
  const chunkTitle = citation.chunkTitle.trim();
  if (!docTitle) return chunkTitle;
  if (!chunkTitle) return docTitle;
  if (chunkTitle.includes(docTitle)) return chunkTitle;
  return `${docTitle} · ${chunkTitle}`;
}

function isValidSubject(value: unknown): value is SubjectType {
  return value === 'calculus' || value === 'linalg';
}

function normalizeStringArray(raw: unknown, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const list: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (trimmed && !list.includes(trimmed)) {
      list.push(trimmed);
    }
    if (list.length >= maxLen) break;
  }
  return list;
}

function normalizeScoreNumber(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function normalizeRagCitations(raw: unknown): StoredRagCitation[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const list: StoredRagCitation[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const chunkId = typeof obj.chunkId === 'string' ? obj.chunkId.trim() : '';
    const docId = typeof obj.docId === 'string' ? obj.docId.trim() : '';
    const chunkTitle =
      typeof obj.chunkTitle === 'string' ? obj.chunkTitle.trim() : '';
    if (!chunkId || !docId || !chunkTitle) continue;

    const rawBreakdown =
      obj.breakdown && typeof obj.breakdown === 'object'
        ? (obj.breakdown as Record<string, unknown>)
        : {};

    list.push({
      chunkId,
      docId,
      docTitle:
        typeof obj.docTitle === 'string' && obj.docTitle.trim()
          ? obj.docTitle.trim()
          : '本地真题库',
      sourceFile:
        typeof obj.sourceFile === 'string' && obj.sourceFile.trim()
          ? obj.sourceFile.trim()
          : 'exam.md',
      chunkTitle,
      year:
        typeof obj.year === 'string' && obj.year.trim()
          ? obj.year.trim()
          : undefined,
      score: normalizeScoreNumber(obj.score),
      breakdown: {
        lexicalScore: normalizeScoreNumber(rawBreakdown.lexicalScore),
        mathScore: normalizeScoreNumber(rawBreakdown.mathScore),
        tagScore: normalizeScoreNumber(rawBreakdown.tagScore)
      },
      hintSummary:
        typeof obj.hintSummary === 'string' ? obj.hintSummary.trim() : '',
      matchedOperators: normalizeStringArray(obj.matchedOperators, 8),
      matchedTags: normalizeStringArray(obj.matchedTags, 6),
      matchedTerms: normalizeStringArray(obj.matchedTerms, 6)
    });
  }

  return list.length > 0 ? list : undefined;
}

const ALLOWED_TOOL_STATUSES = new Set<AgentToolStatus>([
  'running',
  'success',
  'error',
  'pending_confirm',
  'installed',
  'dismissed',
  'undone'
]);

const ALLOWED_TOOL_NAMES = new Set<AgentToolName>([
  'search_local_exams',
  'query_mistakes',
  'list_due_flashcards',
  'web_search',
  'create_study_doc',
  'create_flashcards',
  'save_learner_memory',
  'install_declarative_plugin',
  'render_interactive_widget',
  'render_canvas_artifact',
  'verify_math_numerically'
]);

const FORBIDDEN_PROP_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_WIDGET_PROPS_BYTES = 2048;

function hasForbiddenKeysOrDepth(value: unknown, depth = 0): boolean {
  if (depth > 8) return true;
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenKeysOrDepth(item, depth + 1));
  }
  const obj = value as Record<string, unknown>;
  for (const forbidden of FORBIDDEN_PROP_KEYS) {
    if (Object.prototype.hasOwnProperty.call(obj, forbidden)) return true;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_PROP_KEYS.has(k)) return true;
    if (hasForbiddenKeysOrDepth(v, depth + 1)) return true;
  }
  return false;
}

function normalizeWidgetRender(raw: unknown): WidgetRenderMeta | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const widgetId =
    typeof obj.widgetId === 'string' ? obj.widgetId.trim() : '';
  const instanceKey =
    typeof obj.instanceKey === 'string' ? obj.instanceKey.trim() : '';
  if (!widgetId || !instanceKey) return undefined;
  let props: Record<string, unknown> | undefined;
  if (
    obj.props &&
    typeof obj.props === 'object' &&
    !Array.isArray(obj.props) &&
    !hasForbiddenKeysOrDepth(obj.props)
  ) {
    try {
      const encoded = new TextEncoder().encode(JSON.stringify(obj.props));
      if (encoded.byteLength <= MAX_WIDGET_PROPS_BYTES) {
        props = obj.props as Record<string, unknown>;
      }
    } catch {
      props = undefined;
    }
  }
  return {
    widgetId,
    instanceKey,
    title:
      typeof obj.title === 'string' && obj.title.trim()
        ? obj.title.trim().slice(0, 60)
        : undefined,
    props
  };
}

function normalizeCanvasArtifact(
  raw: unknown
): CanvasArtifactMeta | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const artifactId =
    typeof obj.artifactId === 'string' ? obj.artifactId.trim() : '';
  const instanceKey =
    typeof obj.instanceKey === 'string' ? obj.instanceKey.trim() : '';
  const title = typeof obj.title === 'string' ? obj.title.trim() : '';
  if (!artifactId || !instanceKey || !title) return undefined;
  // 严格只保留轻量元数据，绝不把 html/css/js 源码写入会话记录
  return {
    artifactId,
    instanceKey,
    title: title.slice(0, 60),
    summary:
      typeof obj.summary === 'string' && obj.summary.trim()
        ? obj.summary.trim().slice(0, 200)
        : undefined,
    skillName:
      typeof obj.skillName === 'string' && obj.skillName.trim()
        ? obj.skillName.trim().slice(0, 48)
        : undefined,
    fromWebSearch: obj.fromWebSearch === true ? true : undefined,
    isOfficialDemo: obj.isOfficialDemo === true ? true : undefined
  };
}

function normalizeToolUndoAction(raw: unknown): ToolUndoAction | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  if (
    obj.type === 'delete_study_doc' &&
    typeof obj.docId === 'string' &&
    obj.docId.trim()
  ) {
    return {
      type: 'delete_study_doc',
      docId: obj.docId.trim(),
      title: typeof obj.title === 'string' ? obj.title.trim() : undefined
    };
  }
  if (obj.type === 'delete_flashcards' && Array.isArray(obj.cardIds)) {
    const cardIds = obj.cardIds
      .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      .map((id) => id.trim());
    if (cardIds.length === 0) return undefined;
    return { type: 'delete_flashcards', cardIds };
  }
  if (
    obj.type === 'delete_memory' &&
    typeof obj.memoryId === 'string' &&
    obj.memoryId.trim()
  ) {
    return {
      type: 'delete_memory',
      memoryId: obj.memoryId.trim(),
      topic: typeof obj.topic === 'string' ? obj.topic.trim() : undefined
    };
  }
  return undefined;
}

function normalizeToolViewAction(raw: unknown): ToolViewAction | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  if (obj.type !== 'open_tab') return undefined;
  if (
    obj.tab !== 'rag' &&
    obj.tab !== 'flashcards' &&
    obj.tab !== 'memory' &&
    obj.tab !== 'notebook'
  ) {
    return undefined;
  }
  const label =
    typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : '查看';
  return { type: 'open_tab', tab: obj.tab, label };
}

function normalizePendingPluginInstall(
  raw: unknown
): PendingPluginInstallMeta | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const pluginId =
    typeof obj.pluginId === 'string' ? obj.pluginId.trim() : '';
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  const rawJson = typeof obj.rawJson === 'string' ? obj.rawJson : '';
  if (!pluginId || !name || !rawJson) return undefined;
  const pluginType =
    obj.pluginType === 'gem' ||
    obj.pluginType === 'theme' ||
    obj.pluginType === 'symbol-pack' ||
    obj.pluginType === 'widget' ||
    obj.pluginType === 'bundle' ||
    obj.pluginType === 'skill'
      ? obj.pluginType
      : 'gem';
  const status: PendingPluginInstallMeta['status'] =
    obj.status === 'installed' || obj.status === 'dismissed'
      ? obj.status
      : 'pending';
  return {
    pluginId,
    pluginType,
    name,
    description:
      typeof obj.description === 'string' && obj.description.trim()
        ? obj.description.trim()
        : undefined,
    rawJson,
    byteSize:
      typeof obj.byteSize === 'number' && Number.isFinite(obj.byteSize)
        ? Math.max(0, Math.round(obj.byteSize))
        : rawJson.length,
    fromWebSearch: obj.fromWebSearch === true ? true : undefined,
    status
  };
}

function normalizeMathVerification(
  obj: Record<string, unknown>,
  toolName: string
): MathVerificationMeta | undefined {
  const nested =
    obj.mathVerification &&
    typeof obj.mathVerification === 'object' &&
    !Array.isArray(obj.mathVerification)
      ? (obj.mathVerification as Record<string, unknown>)
      : null;

  const source =
    nested ??
    (toolName === 'verify_math_numerically' && typeof obj.verified === 'boolean'
      ? obj
      : null);

  if (!source || typeof source.verified !== 'boolean') {
    return undefined;
  }

  const rawSamples = Array.isArray(source.samples)
    ? source.samples
        .filter(
          (item): item is Record<string, unknown> =>
            Boolean(item && typeof item === 'object' && !Array.isArray(item))
        )
        .slice(0, 8)
        .map((item) => ({
          ...(typeof item.x === 'number' && Number.isFinite(item.x)
            ? { x: item.x }
            : {}),
          ...(typeof item.actual === 'number' && Number.isFinite(item.actual)
            ? { actual: item.actual }
            : {}),
          ...(typeof item.expected === 'number' && Number.isFinite(item.expected)
            ? { expected: item.expected }
            : {}),
          ...(typeof item.error === 'number' && Number.isFinite(item.error)
            ? { error: item.error }
            : {}),
          ...(typeof item.label === 'string' && item.label.trim()
            ? { label: item.label.trim().slice(0, 48) }
            : {})
        }))
    : undefined;

  return {
    verified: source.verified,
    mode:
      typeof source.mode === 'string' && source.mode.trim()
        ? source.mode.trim().slice(0, 48)
        : 'unknown',
    validPoints:
      typeof source.validPoints === 'number' && Number.isFinite(source.validPoints)
        ? Math.max(0, Math.round(source.validPoints))
        : undefined,
    maxError:
      typeof source.maxError === 'number' && Number.isFinite(source.maxError)
        ? source.maxError
        : undefined,
    computedValue:
      typeof source.computedValue === 'number' &&
      Number.isFinite(source.computedValue)
        ? source.computedValue
        : undefined,
    expectedValue:
      typeof source.expectedValue === 'number' &&
      Number.isFinite(source.expectedValue)
        ? source.expectedValue
        : undefined,
    summary:
      typeof source.summary === 'string' && source.summary.trim()
        ? source.summary.trim().slice(0, 200)
        : undefined,
    samples: rawSamples && rawSamples.length > 0 ? rawSamples : undefined
  };
}

function normalizeToolTrace(raw: unknown): AgentToolTraceEntry[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const list: AgentToolTraceEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const toolName =
      typeof obj.toolName === 'string' ? obj.toolName.trim() : '';
    if (!toolName || !ALLOWED_TOOL_NAMES.has(toolName as AgentToolName)) continue;
    const statusCandidate =
      typeof obj.status === 'string' ? (obj.status as AgentToolStatus) : 'success';
    const status: AgentToolStatus =
      statusCandidate === 'running'
        ? 'error'
        : ALLOWED_TOOL_STATUSES.has(statusCandidate)
          ? statusCandidate
          : 'success';
    list.push({
      id:
        typeof obj.id === 'string' && obj.id.trim()
          ? obj.id.trim()
          : generateChatId('tr'),
      toolName,
      label:
        typeof obj.label === 'string' && obj.label.trim()
          ? obj.label.trim()
          : toolName,
      status,
      durationMs:
        typeof obj.durationMs === 'number' && Number.isFinite(obj.durationMs)
          ? Math.max(0, Math.round(obj.durationMs))
          : 0,
      summary: typeof obj.summary === 'string' ? obj.summary.trim() : '',
      step:
        typeof obj.step === 'number' && Number.isFinite(obj.step)
          ? Math.max(1, Math.round(obj.step))
          : undefined,
      isDemo: obj.isDemo === true ? true : undefined,
      undoAction: normalizeToolUndoAction(obj.undoAction),
      undone: obj.undone === true ? true : undefined,
      viewAction: normalizeToolViewAction(obj.viewAction),
      pendingInstall: normalizePendingPluginInstall(obj.pendingInstall),
      widgetRender: normalizeWidgetRender(obj.widgetRender),
      canvasArtifact: normalizeCanvasArtifact(obj.canvasArtifact),
      mathVerification: normalizeMathVerification(obj, toolName)
    });
    if (list.length >= 24) break;
  }
  return list.length > 0 ? list : undefined;
}

function normalizeMessage(raw: unknown): StoredChatMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  if (item.role !== 'user' && item.role !== 'assistant') return null;

  const rawText = typeof item.text === 'string' ? item.text : '';
  const actionType: SocraticActionType | undefined =
    item.actionType === 'STRONG_HINT' ||
    item.actionType === 'SHOW_STEP' ||
    item.actionType === 'UNLOCK_FULL_SOLUTION'
      ? item.actionType
      : undefined;

  let text = rawText;
  let readyForQuiz = typeof item.readyForQuiz === 'boolean' ? item.readyForQuiz : false;

  if (item.role === 'assistant') {
    const stripped = stripReadyForQuizTag(rawText);
    text = stripped.cleanContent;
    readyForQuiz = readyForQuiz || stripped.readyForQuiz;
  }

  const interrupted: StoredChatMessage['interrupted'] =
    item.interrupted === 'stopped' ||
    item.interrupted === 'network' ||
    item.interrupted === 'timeout'
      ? item.interrupted
      : undefined;

  return {
    id: typeof item.id === 'string' && item.id ? item.id : generateChatId('msg'),
    role: item.role,
    text,
    reasoning:
      typeof item.reasoning === 'string' && item.reasoning.trim()
        ? item.reasoning
        : undefined,
    assetId:
      typeof item.assetId === 'string' && item.assetId.trim()
        ? item.assetId.trim()
        : undefined,
    imageDataUrl:
      typeof item.imageDataUrl === 'string' && item.imageDataUrl.startsWith('data:image/')
        ? item.imageDataUrl
        : undefined,
    imageEvicted: item.imageEvicted === true ? true : undefined,
    actionType,
    readyForQuiz: readyForQuiz ? true : undefined,
    fullSolutionUnlocked: item.fullSolutionUnlocked === true ? true : undefined,
    isDemo: item.isDemo === true ? true : undefined,
    isRemedial: item.isRemedial === true ? true : undefined,
    gemName:
      typeof item.gemName === 'string' && item.gemName.trim()
        ? item.gemName.trim().slice(0, 40)
        : undefined,
    stopped: item.stopped === true ? true : undefined,
    interrupted,
    interruptedMessage:
      typeof item.interruptedMessage === 'string' &&
      item.interruptedMessage.trim()
        ? item.interruptedMessage.trim().slice(0, 180)
        : undefined,
    manualCollected: item.manualCollected === true ? true : undefined,
    ragCitations: normalizeRagCitations(item.ragCitations),
    toolTrace: normalizeToolTrace(item.toolTrace),
    createdAt:
      typeof item.createdAt === 'string' && item.createdAt
        ? item.createdAt
        : new Date().toISOString()
  };
}

function isQuizOptionKey(value: unknown): value is QuizOptionKey {
  return value === 'A' || value === 'B' || value === 'C' || value === 'D';
}

function normalizeQuizOptionMap(
  raw: unknown
): Record<QuizOptionKey, string> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const result = {} as Record<QuizOptionKey, string>;
  for (const key of QUIZ_OPTION_KEYS) {
    if (typeof obj[key] !== 'string' || !obj[key].trim()) return null;
    result[key] = obj[key];
  }
  return result;
}

function normalizeStoredQuiz(raw: unknown): VariantQuiz | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const topic = typeof obj.topic === 'string' ? obj.topic.trim() : '';
  const question = typeof obj.question === 'string' ? obj.question.trim() : '';
  const correctIdea =
    typeof obj.correctIdea === 'string' ? obj.correctIdea.trim() : '';
  const options = normalizeQuizOptionMap(obj.options);
  const explanations = normalizeQuizOptionMap(obj.explanations);
  if (
    !topic ||
    !question ||
    !correctIdea ||
    !options ||
    !explanations ||
    !isQuizOptionKey(obj.correctOption)
  ) {
    return null;
  }

  const tags = Array.isArray(obj.tags)
    ? obj.tags
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim())
    : [topic];

  return {
    topic,
    tags: tags.length > 0 ? tags : [topic],
    question,
    options,
    correctOption: obj.correctOption,
    explanations,
    correctIdea
  };
}

function normalizeQuizState(raw: unknown): StoredVariantQuizState | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const updatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt
      ? obj.updatedAt
      : new Date().toISOString();
  const anchorMessageId =
    typeof obj.anchorMessageId === 'string' && obj.anchorMessageId
      ? obj.anchorMessageId
      : undefined;

  // 若上次刷新时变式题尚在请求中，则恢复为可点击重试的错误态，防止永久转圈
  if (obj.status === 'loading') {
    return {
      status: 'error',
      anchorMessageId,
      errorMessage: '上次变式题生成中断，请点击重试。',
      updatedAt
    };
  }

  if (obj.status === 'error') {
    return {
      status: 'error',
      anchorMessageId,
      errorMessage:
        typeof obj.errorMessage === 'string' && obj.errorMessage.trim()
          ? obj.errorMessage.trim()
          : '变式题格式异常，请点击重试。',
      updatedAt
    };
  }

  if (obj.status === 'ready') {
    const quiz = normalizeStoredQuiz(obj.quiz);
    if (!quiz) return undefined;
    return {
      status: 'ready',
      anchorMessageId,
      quiz,
      selectedOption: isQuizOptionKey(obj.selectedOption)
        ? obj.selectedOption
        : undefined,
      autoMistakeSaved: obj.autoMistakeSaved === true ? true : undefined,
      manualCollected: obj.manualCollected === true ? true : undefined,
      isDemo: obj.isDemo === true ? true : undefined,
      updatedAt
    };
  }

  return undefined;
}

export function normalizeSession(raw: unknown): ChatSession | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const subject: SubjectType = isValidSubject(obj.subject) ? obj.subject : 'calculus';
  const rawMessages = Array.isArray(obj.messages) ? obj.messages : [];
  const messages = rawMessages
    .map(normalizeMessage)
    .filter((msg): msg is StoredChatMessage => msg !== null);

  const now = new Date().toISOString();
  const createdAt =
    typeof obj.createdAt === 'string' && obj.createdAt ? obj.createdAt : now;
  const updatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt ? obj.updatedAt : createdAt;
  const quizState = normalizeQuizState(obj.quizState);
  const ragContext = normalizeRagCitations(obj.ragContext);
  const relatedExamTitle =
    typeof obj.relatedExamTitle === 'string' && obj.relatedExamTitle.trim()
      ? obj.relatedExamTitle.trim()
      : ragContext?.[0]
        ? formatRelatedExamTitle(ragContext[0])
        : undefined;

  return {
    id: typeof obj.id === 'string' && obj.id ? obj.id : generateChatId('sess'),
    title:
      typeof obj.title === 'string' && obj.title.trim()
        ? obj.title.trim()
        : SUBJECT_LABELS[subject].defaultTitle,
    subject,
    subjectId:
      typeof obj.subjectId === 'string' && obj.subjectId.trim()
        ? obj.subjectId.trim()
        : undefined,
    archived: obj.archived === true ? true : undefined,
    sessionKind: obj.sessionKind === 'creator' ? 'creator' : undefined,
    messages,
    quizState,
    ragContext,
    relatedExamTitle,
    examSetId:
      typeof obj.examSetId === 'string' && obj.examSetId.trim()
        ? obj.examSetId.trim()
        : undefined,
    questionId:
      typeof obj.questionId === 'string' && obj.questionId.trim()
        ? obj.questionId.trim()
        : undefined,
    createdAt,
    updatedAt
  };
}

export function loadChatSessions(): LoadedChatState {
  if (typeof window === 'undefined') {
    return { sessions: [], activeSessionId: '' };
  }

  try {
    const raw = window.localStorage.getItem(CHAT_SESSIONS_STORAGE_KEY);
    const savedActiveId = window.localStorage.getItem(CHAT_ACTIVE_SESSION_KEY);
    if (!raw) {
      return { sessions: [], activeSessionId: '' };
    }

    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      throw new Error('Invalid chat sessions structure');
    }

    const sessions = parsed
      .map(normalizeSession)
      .filter((s): s is ChatSession => s !== null);

    if (sessions.length === 0) {
      return { sessions: [], activeSessionId: '' };
    }

    const activeExists =
      savedActiveId !== null && sessions.some((s) => s.id === savedActiveId);
    return {
      sessions,
      activeSessionId: activeExists && savedActiveId ? savedActiveId : sessions[0].id
    };
  } catch {
    return { sessions: [], activeSessionId: '' };
  }
}

function isQuotaExceededError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { name?: string; code?: number };
  return (
    err.name === 'QuotaExceededError' ||
    err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    err.code === 22 ||
    err.code === 1014
  );
}

function stripImagesFromSession(
  session: ChatSession,
  preserveLatestImageCount: number
): { session: ChatSession; strippedCount: number } {
  let strippedCount = 0;
  let keptCount = 0;

  const reversedMessages = [...session.messages].reverse().map((msg) => {
    if (!msg.imageDataUrl) return msg;
    if (keptCount < preserveLatestImageCount) {
      keptCount += 1;
      return msg;
    }
    strippedCount += 1;
    const { imageDataUrl: _removed, ...rest } = msg;
    return {
      ...rest,
      imageEvicted: true
    };
  });

  return {
    session: {
      ...session,
      messages: reversedMessages.reverse()
    },
    strippedCount
  };
}

/**
 * 将会话列表持久化至 localStorage；遇到 QuotaExceededError 时阶梯清理历史图片保留全部文字，杜绝崩溃
 */
export function saveChatSessions(
  sessions: ChatSession[],
  activeSessionId: string
): SaveSessionsResult {
  if (typeof window === 'undefined') {
    return { ok: true, evictedOldImages: false };
  }

  const tryWrite = (candidateSessions: ChatSession[]) => {
    window.localStorage.setItem(
      CHAT_SESSIONS_STORAGE_KEY,
      JSON.stringify(candidateSessions)
    );
    window.localStorage.setItem(CHAT_ACTIVE_SESSION_KEY, activeSessionId);
  };

  try {
    tryWrite(sessions);
    return { ok: true, evictedOldImages: false };
  } catch (firstError) {
    if (!isQuotaExceededError(firstError)) {
      return {
        ok: false,
        evictedOldImages: false,
        errorMessage: '浏览器本地存储暂不可用，当前对话将保留在本次会话内存中。'
      };
    }

    // 阶梯 1：优先剥离非当前会话中的历史附图，保留全部文字与当前会话图片
    let totalStripped = 0;
    const tier1Sessions = sessions.map((session) => {
      if (session.id === activeSessionId) return session;
      const res = stripImagesFromSession(session, 0);
      totalStripped += res.strippedCount;
      return res.session;
    });

    if (totalStripped > 0) {
      try {
        tryWrite(tier1Sessions);
        return { ok: true, evictedOldImages: true };
      } catch {
        // 继续降级
      }
    }

    // 阶梯 2：剥离当前会话早期历史附图，仅尽量保留最新 1 张图
    const tier2Sessions = tier1Sessions.map((session) => {
      if (session.id !== activeSessionId) return session;
      const res = stripImagesFromSession(session, 1);
      totalStripped += res.strippedCount;
      return res.session;
    });

    try {
      tryWrite(tier2Sessions);
      return { ok: true, evictedOldImages: true };
    } catch {
      // 阶梯 3：剥离所有缓存附图，力保文字记录落盘不丢失
      const tier3Sessions = tier2Sessions.map((session) => {
        const res = stripImagesFromSession(session, 0);
        return res.session;
      });
      try {
        tryWrite(tier3Sessions);
        return { ok: true, evictedOldImages: true };
      } catch {
        return {
          ok: false,
          evictedOldImages: true,
          errorMessage: '浏览器本地存储空间已满，建议删除部分旧会话以继续持久化保存。'
        };
      }
    }
  }
}

/**
 * 将本地会话消息转换为 llm.ts 所需的 OpenAI 兼容消息数组：
 * - 无图用户消息严格保持纯 string 格式，确保兼容所有纯文本模型接口
 * - 有图用户消息转为多模态 content 数组（text + image_url）
 * - 纯图无文字时自动补全默认苏格拉底引导文本
 */
export function toApiChatMessages(
  systemPrompt: string,
  messages: StoredChatMessage[]
): ChatMessage[] {
  const apiMessages: ChatMessage[] = [{ role: 'system', content: systemPrompt }];

  for (const msg of messages) {
    if (msg.role === 'assistant') {
      apiMessages.push({
        role: 'assistant',
        content: msg.text
      });
      continue;
    }

    const actionPrefix =
      msg.actionType === 'STRONG_HINT'
        ? `${SOCRATIC_ACTION_TAGS.STRONG_HINT}\n`
        : msg.actionType === 'SHOW_STEP'
          ? `${SOCRATIC_ACTION_TAGS.SHOW_STEP}\n`
          : msg.actionType === 'UNLOCK_FULL_SOLUTION'
            ? `${SOCRATIC_ACTION_TAGS.UNLOCK_FULL_SOLUTION}\n`
            : '';

    const trimmedText = msg.text.trim();
    let effectiveBody = trimmedText;
    if (!effectiveBody) {
      if (msg.imageDataUrl) {
        effectiveBody = DEFAULT_IMAGE_ONLY_PROMPT;
      } else if (msg.actionType === 'STRONG_HINT') {
        effectiveBody = '我在这步卡住了，请给我一个当前步骤的强提示（不要直接给最终答案）。';
      } else if (msg.actionType === 'SHOW_STEP') {
        effectiveBody = '我还是不太会变形，请仅演示当前卡住的这一步，然后把下一步交给我算。';
      } else if (msg.actionType === 'UNLOCK_FULL_SOLUTION') {
        effectiveBody = '我已独立思考过，现在请直接给出这道题的完整推导过程与最终答案。';
      } else {
        effectiveBody = '请继续按苏格拉底方式引导我思考。';
      }
    }

    const fullText = `${actionPrefix}${effectiveBody}`.trim();

    if (msg.imageDataUrl) {
      const parts: ChatMessageContentPart[] = [
        { type: 'text', text: fullText },
        {
          type: 'image_url',
          image_url: {
            url: msg.imageDataUrl,
            detail: 'auto'
          }
        }
      ];
      apiMessages.push({
        role: 'user',
        content: parts
      });
    } else {
      apiMessages.push({
        role: 'user',
        content: fullText
      });
    }
  }

  return apiMessages;
}

/**
 * 异步从 Dexie 加载全部会话（等待迁移与水合完成后才返回；仅当库中真正空表时才初始化 1 条默认会话）
 */
export async function loadChatSessionsAsync(): Promise<LoadedChatState> {
  if (typeof window === 'undefined') {
    return { sessions: [], activeSessionId: '' };
  }

  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    return loadChatSessions();
  }

  try {
    const rawRecords = await db.sessions.orderBy('updatedAt').reverse().toArray();
    const sessions = rawRecords
      .map(normalizeSession)
      .filter((s): s is ChatSession => s !== null);

    if (sessions.length === 0) {
      return { sessions: [], activeSessionId: '' };
    }

    let savedActiveId: string | null = null;
    try {
      savedActiveId = window.localStorage.getItem(CHAT_ACTIVE_SESSION_KEY);
    } catch {
      savedActiveId = null;
    }

    const activeExists =
      savedActiveId !== null && sessions.some((s) => s.id === savedActiveId);
    return {
      sessions,
      activeSessionId: activeExists && savedActiveId ? savedActiveId : sessions[0].id
    };
  } catch {
    return loadChatSessions();
  }
}

/**
 * 异步将当前会话列表落盘至 Dexie，并清理已删除会话的孤立图片 Blob
 */
export async function saveChatSessionsAsync(
  sessions: ChatSession[],
  activeSessionId: string
): Promise<SaveSessionsResult> {
  if (typeof window === 'undefined') {
    return { ok: true, evictedOldImages: false };
  }

  try {
    window.localStorage.setItem(CHAT_ACTIVE_SESSION_KEY, activeSessionId);
  } catch {
    // 忽略局部写入异常
  }

  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    return saveChatSessions(sessions, activeSessionId);
  }

  try {
    const nextIds = new Set(sessions.map((s) => s.id));
    await db.transaction(
      'rw',
      [db.sessions, db.assets, db.questions],
      async () => {
        const existingIds = await db.sessions.toCollection().primaryKeys();
        const deletedIds = existingIds.filter((id) => !nextIds.has(id));
        if (deletedIds.length > 0) {
          await db.sessions.bulkDelete(deletedIds);
          for (const deletedId of deletedIds) {
            await db.assets
              .where('sessionId')
              .equals(deletedId)
              .filter((asset) => !asset.questionId)
              .delete();
            const linkedQuestions = await db.questions
              .where('sessionId')
              .equals(deletedId)
              .toArray();
            if (linkedQuestions.length > 0) {
              await db.questions.bulkPut(
                linkedQuestions.map((q) => ({ ...q, sessionId: undefined }))
              );
            }
          }
        }
        if (sessions.length > 0) {
          await db.sessions.bulkPut(sessions as SessionRecord[]);
        }
      }
    );
    return { ok: true, evictedOldImages: false };
  } catch {
    return {
      ok: false,
      evictedOldImages: false,
      errorMessage: 'IndexedDB 存储写入失败，当前对话将保留在本次会话内存中。'
    };
  }
}

/**
 * 异步将本地会话消息转为 OpenAI 兼容多模态请求数组：
 * 若消息仅存 assetId，则在发包前从 Dexie assets 表按需读取 Blob 转为 Base64 DataURL
 */
export async function toApiChatMessagesAsync(
  systemPrompt: string,
  messages: StoredChatMessage[]
): Promise<ChatMessage[]> {
  const resolvedMessages: StoredChatMessage[] = await Promise.all(
    messages.map(async (msg) => {
      if (msg.role !== 'user' || msg.imageDataUrl || !msg.assetId) {
        return msg;
      }
      const dataUrl = await getAssetAsDataUrl(msg.assetId);
      if (!dataUrl) {
        return msg;
      }
      return {
        ...msg,
        imageDataUrl: dataUrl
      };
    })
  );

  return toApiChatMessages(systemPrompt, resolvedMessages);
}

export function sessionContainsImages(messages: StoredChatMessage[]): boolean {
  return messages.some((msg) => Boolean(msg.assetId || msg.imageDataUrl));
}
