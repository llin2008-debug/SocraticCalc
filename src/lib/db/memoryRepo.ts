import type {
  CreateMemoryInput,
  LearnerMemoryItem,
  MemoryKind,
  RecalledMemoryItem,
  UpdateMemoryInput
} from '../../types/memory';
import type { SubjectType } from '../../types/rag';
import type { QuotaTier } from '../../types/search';
import {
  extractMathOperators,
  inferTagsFromText,
  tokenizeForRag
} from '../rag/chunker';
import { getQuotaLimits } from '../search/searchConfigStorage';
import {
  classifySubjectFromText,
  loadSubjects
} from '../subjects/subjectStorage';
import { db, type MemoryRecord } from './database';
import { ensureDexieReady } from './migration';

const MEMORIES_FALLBACK_STORAGE_KEY = 'socraticcalc_memories_fallback_v1';

const KIND_DEFAULT_TOPICS: Record<MemoryKind, string> = {
  preference: '讲解偏好',
  weakness: '易错薄弱点',
  milestone: '掌握里程碑'
};

function generateMemoryId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `mem_${crypto.randomUUID()}`;
  }
  return `mem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeKind(raw: unknown): MemoryKind {
  if (raw === 'preference' || raw === 'weakness' || raw === 'milestone') {
    return raw;
  }
  return 'weakness';
}

function normalizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const list: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (trimmed && !list.includes(trimmed)) {
      list.push(trimmed);
    }
    if (list.length >= 6) break;
  }
  return list;
}

function clampText(raw: string, maxLen: number): string {
  return Array.from(raw.trim()).slice(0, maxLen).join('');
}

/**
 * 兼容旧版 MemoryRecord.content 与新版 topic/insight/enabled/sourceSessionId 字段
 */
export function normalizeMemoryRecord(raw: unknown): LearnerMemoryItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id =
    typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
  if (!id) return null;

  const kind = normalizeKind(obj.kind);
  const rawContent = typeof obj.content === 'string' ? obj.content.trim() : '';
  const rawTopic = typeof obj.topic === 'string' ? obj.topic.trim() : '';
  const rawInsight = typeof obj.insight === 'string' ? obj.insight.trim() : '';

  let topic = rawTopic;
  let insight = rawInsight;

  if (!topic || !insight) {
    if (rawContent) {
      const splitIdx = rawContent.search(/[：:]/);
      if (splitIdx > 0 && splitIdx < 36) {
        if (!topic) topic = rawContent.slice(0, splitIdx).trim();
        if (!insight) insight = rawContent.slice(splitIdx + 1).trim();
      } else {
        if (!topic) topic = KIND_DEFAULT_TOPICS[kind];
        if (!insight) insight = rawContent;
      }
    }
  }

  if (!topic && !insight) return null;
  const finalTopic = clampText(topic || KIND_DEFAULT_TOPICS[kind], 36);
  const finalInsight = clampText(insight || rawContent || finalTopic, 280);
  const content = `${finalTopic}：${finalInsight}`;
  const now = new Date().toISOString();

  return {
    id,
    kind,
    topic: finalTopic,
    insight: finalInsight,
    content,
    subject:
      obj.subject === 'calculus' || obj.subject === 'linalg'
        ? obj.subject
        : undefined,
    subjectId:
      typeof obj.subjectId === 'string' && obj.subjectId.trim()
        ? obj.subjectId.trim()
        : undefined,
    tags: normalizeTags(obj.tags),
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : true,
    sourceSessionId:
      typeof obj.sourceSessionId === 'string' && obj.sourceSessionId.trim()
        ? obj.sourceSessionId.trim()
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

function toDbRecord(item: LearnerMemoryItem): MemoryRecord {
  return {
    id: item.id,
    kind: item.kind,
    topic: item.topic,
    insight: item.insight,
    content: `${item.topic}：${item.insight}`,
    subject: item.subject,
    subjectId: item.subjectId,
    tags: item.tags,
    enabled: item.enabled,
    sourceSessionId: item.sourceSessionId,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt
  };
}

function readFallbackMemories(): LearnerMemoryItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(MEMORIES_FALLBACK_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeMemoryRecord)
      .filter((item): item is LearnerMemoryItem => item !== null)
      .sort(
        (a, b) =>
          new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );
  } catch {
    return [];
  }
}

function writeFallbackMemories(items: LearnerMemoryItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      MEMORIES_FALLBACK_STORAGE_KEY,
      JSON.stringify(items)
    );
  } catch {
    // 忽略局部存储异常
  }
}

/**
 * 读取全部长期记忆（如需仅取 enabled 条目，严格使用 .toArray() + JS filter）
 */
export async function listMemories(options?: {
  onlyEnabled?: boolean;
  kind?: MemoryKind;
}): Promise<LearnerMemoryItem[]> {
  const ready = await ensureDexieReady();
  let items: LearnerMemoryItem[];

  if (!ready.ok || ready.fallbackToLocalStorage) {
    items = readFallbackMemories();
  } else {
    const rows = await db.memories.toArray();
    items = rows
      .map(normalizeMemoryRecord)
      .filter((item): item is LearnerMemoryItem => item !== null)
      .sort(
        (a, b) =>
          new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );
  }

  return items.filter((item) => {
    if (options?.onlyEnabled && !item.enabled) return false;
    if (options?.kind && item.kind !== options.kind) return false;
    return true;
  });
}

export async function createMemory(
  input: CreateMemoryInput
): Promise<LearnerMemoryItem> {
  const now = new Date().toISOString();
  const kind = normalizeKind(input.kind);
  const topic = clampText(input.topic || KIND_DEFAULT_TOPICS[kind], 36);
  const insight = clampText(input.insight || '', 280);
  if (!insight) {
    throw new Error('记忆内容不能为空。');
  }

  const tags = normalizeTags(input.tags);
  const autoSubj =
    input.subjectId && input.subject
      ? { subject: input.subject, subjectId: input.subjectId }
      : classifySubjectFromText(
          `${topic} ${insight} ${tags.join(' ')}`,
          loadSubjects()
        );
  const item: LearnerMemoryItem = {
    id: generateMemoryId(),
    kind,
    topic,
    insight,
    content: `${topic}：${insight}`,
    subject: input.subject ?? autoSubj.subject,
    subjectId: input.subjectId?.trim() || autoSubj.subjectId,
    tags: tags.length > 0 ? tags : inferTagsFromText(`${topic} ${insight}`).slice(0, 4),
    enabled: typeof input.enabled === 'boolean' ? input.enabled : true,
    sourceSessionId: input.sourceSessionId?.trim() || undefined,
    createdAt: now,
    updatedAt: now
  };

  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    const current = readFallbackMemories();
    writeFallbackMemories([item, ...current]);
    return item;
  }

  await db.memories.put(toDbRecord(item));
  return item;
}

export async function updateMemory(
  id: string,
  patch: UpdateMemoryInput
): Promise<LearnerMemoryItem | null> {
  if (!id) return null;
  const all = await listMemories();
  const target = all.find((item) => item.id === id);
  if (!target) return null;

  const nextKind = patch.kind ? normalizeKind(patch.kind) : target.kind;
  const nextTopic =
    patch.topic !== undefined
      ? clampText(patch.topic || KIND_DEFAULT_TOPICS[nextKind], 36)
      : target.topic;
  const nextInsight =
    patch.insight !== undefined
      ? clampText(patch.insight, 280)
      : target.insight;
  if (!nextInsight) {
    throw new Error('记忆内容不能为空。');
  }

  const updated: LearnerMemoryItem = {
    ...target,
    kind: nextKind,
    topic: nextTopic,
    insight: nextInsight,
    content: `${nextTopic}：${nextInsight}`,
    subject:
      patch.subject === 'calculus' || patch.subject === 'linalg'
        ? patch.subject
        : target.subject,
    subjectId:
      'subjectId' in patch
        ? patch.subjectId?.trim() || undefined
        : target.subjectId,
    tags: patch.tags !== undefined ? normalizeTags(patch.tags) : target.tags,
    enabled:
      typeof patch.enabled === 'boolean' ? patch.enabled : target.enabled,
    updatedAt: new Date().toISOString()
  };

  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    const nextList = all.map((item) => (item.id === id ? updated : item));
    writeFallbackMemories(nextList);
    return updated;
  }

  await db.memories.put(toDbRecord(updated));
  return updated;
}

export async function toggleMemoryEnabled(
  id: string,
  enabled: boolean
): Promise<LearnerMemoryItem | null> {
  return updateMemory(id, { enabled });
}

export async function deleteMemory(id: string): Promise<boolean> {
  if (!id) return false;
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    const current = readFallbackMemories();
    const next = current.filter((item) => item.id !== id);
    writeFallbackMemories(next);
    return next.length !== current.length;
  }

  const existing = await db.memories.get(id);
  if (!existing) return false;
  await db.memories.delete(id);
  return true;
}

const DEMO_SAMPLE_MEMORIES: ReadonlyArray<CreateMemoryInput> = [
  {
    kind: 'preference',
    topic: '讲解节奏偏好',
    insight:
      '希望先点出几何直观或矩阵特殊结构，再引导代数变形；每步收尾提醒检查边界与符号。',
    tags: ['分步引导', '结构直观'],
    enabled: true
  },
  {
    kind: 'weakness',
    topic: '等价无穷小加减项陷阱',
    insight:
      '求 $\\lim_{x\\to 0}\\frac{x-\\sin x}{x^3}$ 等加减相消极限时容易误用等价无穷小，需优先考虑泰勒展开至与分母同阶。',
    tags: ['极限', '等价无穷小', '泰勒展开'],
    enabled: true
  }
];

let demoMemorySeedPromise: Promise<boolean> | null = null;

/**
 * demoMode: true 且记忆库为空时，预置 2 条示例记忆（preference + weakness）
 */
export async function ensureDemoMemories(demoMode: boolean): Promise<boolean> {
  if (!demoMode || typeof window === 'undefined') return false;
  if (demoMemorySeedPromise) return demoMemorySeedPromise;

  demoMemorySeedPromise = (async () => {
    try {
      const existing = await listMemories();
      if (existing.length > 0) return false;
      for (const seed of DEMO_SAMPLE_MEMORIES) {
        await createMemory(seed);
      }
      return true;
    } finally {
      demoMemorySeedPromise = null;
    }
  })();

  return demoMemorySeedPromise;
}

function scoreMemoryRelevance(
  memory: LearnerMemoryItem,
  queryTokens: Set<string>,
  queryOps: Set<string>,
  queryTags: Set<string>
): number {
  const haystack = `${memory.topic}\n${memory.insight}\n${memory.tags.join(' ')}`;
  const memTokens = tokenizeForRag(haystack);
  const memOps = extractMathOperators(haystack);
  const memTags = new Set([
    ...memory.tags,
    ...inferTagsFromText(haystack)
  ]);

  let tokenHits = 0;
  for (const tok of queryTokens) {
    if (memTokens.includes(tok)) {
      tokenHits += 1;
    }
  }
  let opHits = 0;
  for (const op of queryOps) {
    if (memOps.includes(op)) {
      opHits += 1;
    }
  }
  let tagHits = 0;
  for (const tag of queryTags) {
    if (memTags.has(tag)) {
      tagHits += 1;
    }
  }

  return tokenHits * 1.0 + opHits * 1.6 + tagHits * 2.0;
}

/**
 * 按当前配额档位执行长期记忆精准召回 + preference 偏好保底：
 * - 轻量档：总计最多 10 条，preference 保底 3 条
 * - 标准档：总计最多 20 条，preference 保底 5 条
 * - 即使 query 为纯 LaTeX 公式无词面重叠，偏好保底记忆仍会稳定入选
 */
export async function recallRelevantMemories(params: {
  query: string;
  subject?: SubjectType;
  quotaTier: QuotaTier;
  enabled: boolean;
}): Promise<RecalledMemoryItem[]> {
  if (!params.enabled) {
    return [];
  }

  const allEnabled = await listMemories({ onlyEnabled: true });
  if (allEnabled.length === 0) {
    return [];
  }

  const limits = getQuotaLimits(params.quotaTier);
  const queryText = params.query.trim();
  const queryTokens = new Set(tokenizeForRag(queryText));
  const queryOps = new Set(extractMathOperators(queryText));
  const queryTags = new Set(inferTagsFromText(queryText, params.subject));

  const scored = allEnabled.map((memory) => ({
    memory,
    score: scoreMemoryRelevance(memory, queryTokens, queryOps, queryTags),
    updatedMs: new Date(memory.updatedAt).getTime() || 0
  }));

  const sortByScoreThenRecent = (
    a: { score: number; updatedMs: number },
    b: { score: number; updatedMs: number }
  ) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.updatedMs - a.updatedMs;
  };

  const selected: RecalledMemoryItem[] = [];
  const selectedIds = new Set<string>();

  // 1) 偏好保底：优先挑选 preference，保证纯公式输入也能保留讲解风格
  const preferences = scored
    .filter((entry) => entry.memory.kind === 'preference')
    .sort(sortByScoreThenRecent);

  for (const pref of preferences.slice(0, limits.minPreferenceMemoryCount)) {
    selected.push({
      memory: pref.memory,
      score: pref.score,
      reason: 'preference_floor'
    });
    selectedIds.add(pref.memory.id);
  }

  // 2) 其余名额按相关性得分挑选 weakness / milestone 及剩余 preference
  const remainingQuota = limits.maxMemoryInjectCount - selected.length;
  if (remainingQuota > 0) {
    const others = scored
      .filter((entry) => !selectedIds.has(entry.memory.id) && entry.score > 0)
      .sort(sortByScoreThenRecent);

    for (const entry of others.slice(0, remainingQuota)) {
      selected.push({
        memory: entry.memory,
        score: entry.score,
        reason: 'relevance'
      });
      selectedIds.add(entry.memory.id);
    }
  }

  return selected;
}

export function formatMemoryPromptLines(items: RecalledMemoryItem[]): string[] {
  const kindLabel: Record<MemoryKind, string> = {
    preference: '偏好',
    weakness: '薄弱点',
    milestone: '里程碑'
  };
  return items.map(
    (entry) => `[${kindLabel[entry.memory.kind]}] ${entry.memory.content}`
  );
}
