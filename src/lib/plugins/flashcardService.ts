import { exportFile, sanitizeExportFilename, type FileExportResult } from '../../services/fileExport';
import { sendChatCompletion, type ChatMessage } from '../../services/llm';
import type {
  FlashcardAiRefineResult,
  FlashcardCreateInput,
  FlashcardItem,
  FlashcardRating
} from '../../types/flashcard';
import type { SubjectType } from '../../types/rag';
import type { ModelConfig } from '../../types/settings';
import { db, type PluginDataRecord } from '../db/database';
import { ensureDexieReady } from '../db/migration';
import {
  classifySubjectFromText,
  loadSubjects
} from '../subjects/subjectStorage';

export const FLASHCARD_PLUGIN_ID = 'builtin-flashcards';
export const FLASHCARD_KEY_PREFIX = 'card:';
const FLASHCARD_FALLBACK_KEY = 'socraticcalc_flashcards_fallback_v1';
const DAY_MS = 24 * 60 * 60 * 1000;

function generateCardId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `fc_${crypto.randomUUID()}`;
  }
  return `fc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeFlashcard(raw: unknown): FlashcardItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
  const front = typeof obj.front === 'string' ? obj.front.trim() : '';
  const back = typeof obj.back === 'string' ? obj.back.trim() : '';
  if (!id || !front || !back) return null;

  const subject: SubjectType = obj.subject === 'linalg' ? 'linalg' : 'calculus';
  const now = new Date().toISOString();
  const tags = Array.isArray(obj.tags)
    ? obj.tags
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim())
        .slice(0, 6)
    : [];

  return {
    id,
    deck:
      typeof obj.deck === 'string' && obj.deck.trim()
        ? obj.deck.trim()
        : subject === 'calculus'
          ? '高等数学核心卡组'
          : '线性代数核心卡组',
    subject,
    subjectId:
      typeof obj.subjectId === 'string' && obj.subjectId.trim()
        ? obj.subjectId.trim()
        : undefined,
    front,
    back,
    tags,
    sourceSessionId:
      typeof obj.sourceSessionId === 'string' && obj.sourceSessionId.trim()
        ? obj.sourceSessionId.trim()
        : undefined,
    sourceSessionTitle:
      typeof obj.sourceSessionTitle === 'string' && obj.sourceSessionTitle.trim()
        ? obj.sourceSessionTitle.trim()
        : undefined,
    sourceMessageId:
      typeof obj.sourceMessageId === 'string' && obj.sourceMessageId.trim()
        ? obj.sourceMessageId.trim()
        : undefined,
    intervalDays:
      typeof obj.intervalDays === 'number' && Number.isFinite(obj.intervalDays)
        ? Math.max(0, obj.intervalDays)
        : 0,
    repetitions:
      typeof obj.repetitions === 'number' && Number.isFinite(obj.repetitions)
        ? Math.max(0, Math.floor(obj.repetitions))
        : 0,
    easeFactor:
      typeof obj.easeFactor === 'number' && Number.isFinite(obj.easeFactor)
        ? Math.max(1.3, obj.easeFactor)
        : 2.5,
    dueAt:
      typeof obj.dueAt === 'string' && obj.dueAt.trim() ? obj.dueAt.trim() : now,
    lastReviewedAt:
      typeof obj.lastReviewedAt === 'string' && obj.lastReviewedAt.trim()
        ? obj.lastReviewedAt.trim()
        : undefined,
    createdAt:
      typeof obj.createdAt === 'string' && obj.createdAt.trim()
        ? obj.createdAt.trim()
        : now,
    updatedAt:
      typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
        ? obj.updatedAt.trim()
        : now
  };
}

function readFallbackCards(): FlashcardItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FLASHCARD_FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeFlashcard)
      .filter((c): c is FlashcardItem => c !== null);
  } catch {
    return [];
  }
}

function writeFallbackCards(cards: FlashcardItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FLASHCARD_FALLBACK_KEY, JSON.stringify(cards));
  } catch {
    // 忽略局部存储异常
  }
}

export async function listFlashcards(): Promise<FlashcardItem[]> {
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    return readFallbackCards().sort(
      (a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime()
    );
  }

  const rows = await db.pluginData
    .where('pluginId')
    .equals(FLASHCARD_PLUGIN_ID)
    .toArray();

  return rows
    .filter((row) => row.key.startsWith(FLASHCARD_KEY_PREFIX))
    .map((row) => normalizeFlashcard(row.value))
    .filter((card): card is FlashcardItem => card !== null)
    .sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
}

export async function listDueFlashcards(
  nowMs = Date.now()
): Promise<FlashcardItem[]> {
  const all = await listFlashcards();
  return all.filter((card) => {
    const dueMs = new Date(card.dueAt).getTime();
    return Number.isNaN(dueMs) || dueMs <= nowMs;
  });
}

export async function createFlashcards(
  inputs: FlashcardCreateInput[]
): Promise<FlashcardItem[]> {
  if (inputs.length === 0) return [];
  const now = new Date().toISOString();

  const created: FlashcardItem[] = inputs
    .map((input): FlashcardItem | null => {
      const front = input.front.trim();
      const back = input.back.trim();
      if (!front || !back) return null;
      const subjectFallback: SubjectType =
        input.subject === 'linalg' ? 'linalg' : 'calculus';
      const autoSubj = input.subjectId
        ? { subject: subjectFallback, subjectId: input.subjectId.trim() }
        : classifySubjectFromText(
            `${input.deck ?? ''} ${front} ${back} ${(input.tags ?? []).join(' ')}`,
            loadSubjects()
          );
      const subject: SubjectType =
        input.subjectId ? subjectFallback : autoSubj.subject;
      return {
        id: generateCardId(),
        deck:
          input.deck?.trim() ||
          (subject === 'calculus' ? '高等数学核心卡组' : '线性代数核心卡组'),
        subject,
        subjectId: input.subjectId?.trim() || autoSubj.subjectId,
        front,
        back,
        tags: (input.tags ?? [])
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 6),
        sourceSessionId: input.sourceSessionId?.trim() || undefined,
        sourceSessionTitle: input.sourceSessionTitle?.trim() || undefined,
        sourceMessageId: input.sourceMessageId?.trim() || undefined,
        intervalDays: 0,
        repetitions: 0,
        easeFactor: 2.5,
        dueAt: now,
        createdAt: now,
        updatedAt: now
      } satisfies FlashcardItem;
    })
    .filter((item): item is FlashcardItem => item !== null);

  if (created.length === 0) return [];

  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    const existing = readFallbackCards();
    writeFallbackCards([...existing, ...created]);
    return created;
  }

  const records: PluginDataRecord[] = created.map((card) => ({
    pluginId: FLASHCARD_PLUGIN_ID,
    key: `${FLASHCARD_KEY_PREFIX}${card.id}`,
    value: card,
    updatedAt: card.updatedAt
  }));
  await db.pluginData.bulkPut(records);
  return created;
}

/**
 * 纯函数：计算 SM-2 抽认卡下一次复习调度参数
 * - again：重置间隔为 0 天（立即到期，前端队列移至队尾防原地死循环）
 * - hard：间隔设为 1 天
 * - good：按 3 → 7 → 15 → 30 → 60 天递增
 */
export function computeNextFlashcardSchedule(
  card: Pick<FlashcardItem, 'intervalDays' | 'repetitions' | 'easeFactor'>,
  rating: FlashcardRating,
  nowMs = Date.now()
): {
  intervalDays: number;
  repetitions: number;
  easeFactor: number;
  dueAt: string;
  lastReviewedAt: string;
} {
  const safeInterval =
    typeof card.intervalDays === 'number' && Number.isFinite(card.intervalDays)
      ? Math.max(0, card.intervalDays)
      : 0;
  const safeReps =
    typeof card.repetitions === 'number' && Number.isFinite(card.repetitions)
      ? Math.max(0, Math.floor(card.repetitions))
      : 0;
  const safeEase =
    typeof card.easeFactor === 'number' && Number.isFinite(card.easeFactor)
      ? Math.max(1.3, Math.min(3.0, card.easeFactor))
      : 2.5;
  const safeNowMs =
    typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
  const nowIso = new Date(safeNowMs).toISOString();

  let nextInterval = 0;
  let nextReps = safeReps;
  let nextEase = safeEase;

  if (rating === 'again') {
    nextInterval = 0;
    nextReps = 0;
    nextEase = Math.max(1.3, Number((safeEase - 0.2).toFixed(2)));
  } else if (rating === 'hard') {
    nextInterval = 1;
    nextReps = Math.max(1, safeReps);
    nextEase = Math.max(1.3, Number((safeEase - 0.1).toFixed(2)));
  } else {
    nextReps = safeReps + 1;
    if (safeInterval < 3) {
      nextInterval = 3;
    } else if (safeInterval < 7) {
      nextInterval = 7;
    } else if (safeInterval < 15) {
      nextInterval = 15;
    } else {
      nextInterval = Math.min(60, Math.round(safeInterval * 2));
    }
    nextEase = Math.min(3.0, Number((safeEase + 0.05).toFixed(2)));
  }

  const dueIso =
    nextInterval === 0
      ? nowIso
      : new Date(safeNowMs + nextInterval * DAY_MS).toISOString();

  return {
    intervalDays: nextInterval,
    repetitions: nextReps,
    easeFactor: nextEase,
    dueAt: dueIso,
    lastReviewedAt: nowIso
  };
}

/**
 * SM-2 调度更新（按单卡粒度写回 `pluginData`）：
 * - again：重置间隔为 0 天（立即到期，前端队列移至队尾防原地死循环）
 * - hard：间隔设为 1 天
 * - good：按 3 → 7 → 15 天递增
 */
export async function reviewFlashcard(
  id: string,
  rating: FlashcardRating
): Promise<FlashcardItem | null> {
  const all = await listFlashcards();
  const target = all.find((c) => c.id === id);
  if (!target) return null;

  const nextSchedule = computeNextFlashcardSchedule(target, rating, Date.now());
  const nowIso = nextSchedule.lastReviewedAt;

  const updated: FlashcardItem = {
    ...target,
    intervalDays: nextSchedule.intervalDays,
    repetitions: nextSchedule.repetitions,
    easeFactor: nextSchedule.easeFactor,
    dueAt: nextSchedule.dueAt,
    lastReviewedAt: nowIso,
    updatedAt: nowIso
  };

  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    const nextList = all.map((c) => (c.id === id ? updated : c));
    writeFallbackCards(nextList);
    return updated;
  }

  await db.pluginData.put({
    pluginId: FLASHCARD_PLUGIN_ID,
    key: `${FLASHCARD_KEY_PREFIX}${updated.id}`,
    value: updated,
    updatedAt: nowIso
  });

  return updated;
}

export async function deleteFlashcard(id: string): Promise<void> {
  if (!id) return;
  await deleteFlashcards([id]);
}

/**
 * 批量删除抽认卡（Dexie bulkDelete + localStorage 兜底），返回实际删除数量。
 */
export async function deleteFlashcards(ids: string[]): Promise<number> {
  const uniqueIds = Array.from(
    new Set(
      ids
        .filter((id): id is string => typeof id === 'string')
        .map((id) => id.trim())
        .filter(Boolean)
    )
  );
  if (uniqueIds.length === 0) return 0;

  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    const idSet = new Set(uniqueIds);
    const existing = readFallbackCards();
    const nextList = existing.filter((c) => !idSet.has(c.id));
    writeFallbackCards(nextList);
    return existing.length - nextList.length;
  }

  const existing = await listFlashcards();
  const existingIdSet = new Set(existing.map((c) => c.id));
  const matchedIds = uniqueIds.filter((id) => existingIdSet.has(id));
  if (matchedIds.length === 0) return 0;

  const keys: Array<[string, string]> = matchedIds.map((id) => [
    FLASHCARD_PLUGIN_ID,
    `${FLASHCARD_KEY_PREFIX}${id}`
  ]);
  await db.pluginData.bulkDelete(keys);
  return matchedIds.length;
}

export async function updateFlashcardSubject(
  id: string,
  subject: SubjectType,
  subjectId?: string
): Promise<FlashcardItem | null> {
  const res = await updateFlashcard(id, {
    subject,
    subjectId: subjectId?.trim() || subject
  });
  return res?.updated ?? null;
}

export interface FlashcardUpdatePatch {
  front?: string;
  back?: string;
  deck?: string;
  subject?: SubjectType;
  subjectId?: string;
  tags?: string[];
}

/**
 * 编辑指定抽认卡的内容/卡组/学科/标签，返回修改前后快照以支持一键撤销。
 */
export async function updateFlashcard(
  id: string,
  patch: FlashcardUpdatePatch
): Promise<{ previous: FlashcardItem; updated: FlashcardItem } | null> {
  const all = await listFlashcards();
  const target = all.find((c) => c.id === id);
  if (!target) return null;

  const previous: FlashcardItem = { ...target, tags: [...target.tags] };
  const nextFront =
    typeof patch.front === 'string' && patch.front.trim()
      ? patch.front.trim()
      : target.front;
  const nextBack =
    typeof patch.back === 'string' && patch.back.trim()
      ? patch.back.trim()
      : target.back;
  const nextDeck =
    typeof patch.deck === 'string' && patch.deck.trim()
      ? patch.deck.trim().slice(0, 40)
      : target.deck;
  const nextSubject: SubjectType =
    patch.subject === 'calculus' || patch.subject === 'linalg'
      ? patch.subject
      : target.subject;
  const nextSubjectId =
    typeof patch.subjectId === 'string' && patch.subjectId.trim()
      ? patch.subjectId.trim()
      : patch.subject
        ? nextSubject
        : target.subjectId;
  const nextTags = Array.isArray(patch.tags)
    ? patch.tags
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim())
        .slice(0, 6)
    : target.tags;

  const nowIso = new Date().toISOString();
  const updated: FlashcardItem = {
    ...target,
    front: nextFront,
    back: nextBack,
    deck: nextDeck,
    subject: nextSubject,
    subjectId: nextSubjectId,
    tags: nextTags,
    updatedAt: nowIso
  };

  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    const nextList = all.map((c) => (c.id === id ? updated : c));
    writeFallbackCards(nextList);
    return { previous, updated };
  }

  await db.pluginData.put({
    pluginId: FLASHCARD_PLUGIN_ID,
    key: `${FLASHCARD_KEY_PREFIX}${updated.id}`,
    value: updated,
    updatedAt: nowIso
  });
  return { previous, updated };
}

/**
 * 精确恢复抽认卡快照（供 Personal Agent 一键撤销评级或编辑操作）。
 */
export async function restoreFlashcardSnapshot(
  snapshot: FlashcardItem
): Promise<void> {
  if (!snapshot?.id) return;
  const nowIso = new Date().toISOString();
  const restored: FlashcardItem = {
    ...snapshot,
    tags: [...(snapshot.tags ?? [])],
    updatedAt: nowIso
  };

  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    const existing = readFallbackCards();
    const hasExisting = existing.some((c) => c.id === restored.id);
    const nextList = hasExisting
      ? existing.map((c) => (c.id === restored.id ? restored : c))
      : [...existing, restored];
    writeFallbackCards(nextList);
    return;
  }

  await db.pluginData.put({
    pluginId: FLASHCARD_PLUGIN_ID,
    key: `${FLASHCARD_KEY_PREFIX}${restored.id}`,
    value: restored,
    updatedAt: nowIso
  });
}

const DEMO_SAMPLE_CARDS: ReadonlyArray<FlashcardCreateInput> = [
  {
    deck: '高数高频易错卡组',
    subject: 'calculus',
    front:
      '加减项中能否直接使用等价无穷小替换？例如求 $\\lim_{x \\to 0} \\frac{x - \\sin x}{x^3}$ 时能把 $\\sin x$ 换成 $x$ 吗？',
    back:
      '**不能直接替换！**\n\n- **乘除因子**可放心使用等价无穷小；\n- **加减相消项**若替换后主部抵消为 $0$，必须改用**泰勒（麦克劳林）展开**至与分母同阶：$\\sin x = x - \\frac{x^3}{6} + o(x^3)$，原极限等于 $\\frac{1}{6}$。',
    tags: ['等价无穷小陷阱', '泰勒展开']
  },
  {
    deck: '高数高频易错卡组',
    subject: 'calculus',
    front:
      '默写 $\\sin x$、$\\cos x$、$e^x$、$\\ln(1+x)$ 在 $x=0$ 处展开到 $x^3$ 阶的麦克劳林公式。',
    back:
      '- $\\sin x = x - \\frac{x^3}{6} + o(x^3)$\n- $\\cos x = 1 - \\frac{x^2}{2} + o(x^2)$\n- $e^x = 1 + x + \\frac{x^2}{2} + \\frac{x^3}{6} + o(x^3)$\n- $\\ln(1+x) = x - \\frac{x^2}{2} + \\frac{x^3}{3} + o(x^3)$',
    tags: ['泰勒展开', '极限比阶']
  },
  {
    deck: '高数高频易错卡组',
    subject: 'calculus',
    front:
      '中值定理证明题常见组合 $f\'(x) + \\lambda f(x) = 0$ 或 $x f\'(x) + n f(x) = 0$，应构造什么辅助函数用罗尔定理？',
    back:
      '- 见到 $f\'(x) + \\lambda f(x)$：构造 **$F(x) = e^{\\lambda x} f(x)$**\n- 见到 $x f\'(x) + n f(x)$：构造 **$F(x) = x^n f(x)$**\n- 见到 $f\'(x) + g\'(x)f(x)$：构造 **$F(x) = e^{g(x)} f(x)$**\n\n口诀：积分还原法先求通解常数，再把常数分离为 $F(x)$。',
    tags: ['中值定理', '辅助函数构造']
  },
  {
    deck: '高数高频易错卡组',
    subject: 'calculus',
    front:
      '分部积分 $\\int u\\,dv = uv - \\int v\\,du$ 的选 $u$ 优先级口诀是什么？求 $\\int x\\arctan x\\,dx$ 有何巧算技巧？',
    back:
      '选 $u$ 优先级：**「反对幂指三」**（反三角 > 对数 > 幂函数 > 指数 > 三角）。\n\n计算 $\\int x\\arctan x\\,dx$ 时，取 $u = \\arctan x$，并给 $v$ **巧补常数**：$dv = x\\,dx = \\frac{1}{2}d(x^2 + 1)$，可一步与 $\\frac{1}{1+x^2}$ 约分！',
    tags: ['分部积分', '巧补常数']
  }
];

let demoSeedPromise: Promise<boolean> | null = null;

/**
 * demoMode: true 且抽认卡为空时，自动初始化 4 张高数高频样卡
 */
export async function ensureDemoFlashcards(
  demoMode: boolean
): Promise<boolean> {
  if (!demoMode || typeof window === 'undefined') return false;
  if (demoSeedPromise) return demoSeedPromise;

  demoSeedPromise = (async () => {
    try {
      const existing = await listFlashcards();
      if (existing.length > 0) return false;
      await createFlashcards([...DEMO_SAMPLE_CARDS]);
      return true;
    } finally {
      demoSeedPromise = null;
    }
  })();

  return demoSeedPromise;
}

function stripMarkdownFencesForJson(raw: string): string {
  const withoutThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenced = withoutThink.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  const first = withoutThink.indexOf('{');
  const last = withoutThink.lastIndexOf('}');
  if (first !== -1 && last > first) {
    return withoutThink.slice(first, last + 1);
  }
  return withoutThink;
}

/**
 * AI 提炼抽认卡正反面：
 * - 真实 Key 模式统一走 src/services/llm.ts 的 sendChatCompletion
 * - 剥离 ```json 代码块包裹并做 try/catch 兜底，失败返回可读错误供 UI 点击重试
 * - demoMode 下直接本地精简提炼，不发外网请求
 */
export async function refineFlashcardWithAi(params: {
  modelConfig: ModelConfig;
  subject: SubjectType;
  rawFront: string;
  rawBack: string;
  signal?: AbortSignal;
}): Promise<FlashcardAiRefineResult> {
  const { modelConfig, subject, rawFront, rawBack, signal } = params;
  const frontTrim = rawFront.trim();
  const backTrim = rawBack.trim();

  if (modelConfig.demoMode) {
    const cleanFront = frontTrim
      ? frontTrim.slice(0, 180)
      : '请写出本题的关键起手式与收尾边界检查要点。';
    const cleanBack = backTrim
      ? `**核心思路提炼**：\n${backTrim.slice(0, 320)}\n\n- 收尾必查：定义域、绝对值符号与常数检查。`
      : '先识别结构特征，再按分步公式推演并做边界核验。';
    return {
      ok: true,
      front: cleanFront,
      back: cleanBack,
      tags: [subject === 'calculus' ? '高等数学' : '线性代数', 'AI提炼'],
      isDemo: true
    };
  }

  const subjectLabel = subject === 'calculus' ? '《高等数学》' : '《线性代数》';
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: `你是 SocraticCalc ${subjectLabel}记忆卡片提炼助手。请将零散题干与引导记录提炼为 1 张适合考前速记的抽认卡（正面提问 + 背面核心方法与坑点）。
只输出一个纯 JSON 对象，严禁输出 \`\`\`json 代码块或多余解释：
{
  "front": "简练的正面问题（含行内 $...$ 公式）",
  "back": "简明扼要的背面要点（含起手式、核心公式与考场易错点）",
  "tags": ["考点1", "考点2"]
}
注意：JSON 字符串中所有 LaTeX 反斜杠必须双写转义。`
    },
    {
      role: 'user',
      content: `原始正面/题干：\n${frontTrim || '（空）'}\n\n原始背面/解析：\n${backTrim || '（空）'}`
    }
  ];

  try {
    const res = await sendChatCompletion(modelConfig, messages, {
      temperature: 0.3,
      signal
    });

    const candidate = stripMarkdownFencesForJson(res.content);
    const parsed = JSON.parse(candidate) as Record<string, unknown>;
    const front =
      typeof parsed.front === 'string' && parsed.front.trim()
        ? parsed.front.trim()
        : '';
    const back =
      typeof parsed.back === 'string' && parsed.back.trim()
        ? parsed.back.trim()
        : '';

    if (!front || !back) {
      return {
        ok: false,
        error: '模型提炼结果缺少正反面内容，请点击重试。'
      };
    }

    const tags = Array.isArray(parsed.tags)
      ? parsed.tags
          .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
          .map((t) => t.trim())
          .slice(0, 4)
      : [];

    return {
      ok: true,
      front,
      back,
      tags,
      isDemo: Boolean(res.isDemo)
    };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? `AI 提炼失败：${error.message}`
          : 'AI 提炼 JSON 解析失败，请点击重试。'
    };
  }
}

function escapeYaml(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').trim();
}

export async function exportDeckToMarkdown(
  cards: FlashcardItem[],
  deckLabel = 'SocraticCalc 抽认卡组'
): Promise<FileExportResult> {
  const exportedAt = new Date().toISOString();
  const frontmatter = [
    '---',
    `title: "${escapeYaml(deckLabel)}"`,
    `card_count: ${cards.length}`,
    `exported_at: "${exportedAt}"`,
    'generator: "SocraticCalc Flashcards"',
    '---'
  ].join('\n');

  const body = cards
    .map((card, idx) => {
      const tagLine =
        card.tags.length > 0
          ? `> 卡组：${card.deck} · 标签：${card.tags.map((t) => `#${t}`).join(' ')}`
          : `> 卡组：${card.deck}`;
      return [
        `## 卡片 ${idx + 1}`,
        '',
        tagLine,
        '',
        card.front,
        '',
        '<details>',
        '<summary>展开答案（背面）</summary>',
        '',
        card.back,
        '',
        '</details>'
      ].join('\n');
    })
    .join('\n\n---\n\n');

  const content = `${frontmatter}\n\n# ${deckLabel}\n\n${body}\n`;
  const fileName = sanitizeExportFilename(
    `${deckLabel}-${exportedAt.slice(0, 10)}`,
    '.md'
  );

  return exportFile({
    content,
    fileName,
    mimeType: 'text/markdown;charset=utf-8',
    shareTitle: deckLabel
  });
}
