import { db } from '../lib/db/database';
import { ensureDexieReady } from '../lib/db/migration';
import type { MistakeItem, MistakeSource } from '../types/mistake';
import type { SubjectType } from '../types/rag';

export const MISTAKES_STORAGE_KEY = 'socraticcalc_mistakes_v1';

export type AddMistakeInput = Omit<MistakeItem, 'id' | 'createdAt' | 'mastered'> & {
  id?: string;
  createdAt?: string;
  mastered?: boolean;
};

export interface AddMistakeResult {
  added: boolean;
  item: MistakeItem;
  totalCount: number;
}

function generateMistakeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `mistake_${crypto.randomUUID()}`;
  }
  return `mistake_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function isValidSubject(value: unknown): value is SubjectType {
  return value === 'calculus' || value === 'linalg';
}

function isValidSource(value: unknown): value is MistakeSource {
  return value === 'variant-wrong' || value === 'manual';
}

function normalizeDedupText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().toLowerCase();
}

function normalizeTags(tags: unknown, subject: SubjectType): string[] {
  const cleaned: string[] = [];
  if (Array.isArray(tags)) {
    for (const tag of tags) {
      if (typeof tag !== 'string') continue;
      const trimmed = tag.trim();
      if (trimmed && !cleaned.includes(trimmed)) {
        cleaned.push(trimmed);
      }
    }
  }
  if (cleaned.length > 0) {
    return cleaned.slice(0, 6);
  }
  return [subject === 'calculus' ? '高等数学' : '线性代数'];
}

function normalizeOptionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

export function normalizeMistakeItem(raw: unknown): MistakeItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  if (!isValidSubject(obj.subject) || !isValidSource(obj.source)) {
    return null;
  }

  const question = typeof obj.question === 'string' ? obj.question.trim() : '';
  const correctIdea =
    typeof obj.correctIdea === 'string' ? obj.correctIdea.trim() : '';
  if (!question || !correctIdea) {
    return null;
  }

  const defaultTopic =
    obj.subject === 'calculus' ? '高等数学综合' : '线性代数综合';
  const topic =
    typeof obj.topic === 'string' && obj.topic.trim()
      ? obj.topic.trim()
      : defaultTopic;

  const createdAt =
    typeof obj.createdAt === 'string' && obj.createdAt.trim()
      ? obj.createdAt.trim()
      : new Date().toISOString();

  return {
    id:
      typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim()
        : generateMistakeId(),
    subject: obj.subject,
    topic,
    tags: normalizeTags(obj.tags, obj.subject),
    question,
    wrongAttempt: normalizeOptionalString(obj.wrongAttempt),
    correctIdea,
    source: obj.source,
    sessionTitle: normalizeOptionalString(obj.sessionTitle),
    relatedExamTitle: normalizeOptionalString(obj.relatedExamTitle),
    createdAt,
    mastered: Boolean(obj.mastered)
  };
}

/**
 * 读取本地错题本（固定存储键 socraticcalc_mistakes_v1，供当前写入与成员 B 错题本共用）
 */
export function loadMistakes(): MistakeItem[] {
  if (typeof window === 'undefined') {
    return [];
  }

  try {
    const raw = window.localStorage.getItem(MISTAKES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeMistakeItem)
      .filter((item): item is MistakeItem => item !== null);
  } catch {
    return [];
  }
}

function persistMistakes(items: MistakeItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MISTAKES_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // 忽略浏览器存储配额或隐私模式异常，防止界面崩溃
  }
}

/**
 * 新增错题记录（带轻量去重，防止重复点击收藏或重复判题写入多条相同题目）
 */
export function addMistake(input: AddMistakeInput): AddMistakeResult {
  const existingList = loadMistakes();

  const subject: SubjectType =
    input.subject === 'linalg' ? 'linalg' : 'calculus';
  const question = input.question.trim();
  const correctIdea = input.correctIdea.trim();
  const sessionTitle = normalizeOptionalString(input.sessionTitle);
  const topic =
    input.topic.trim() ||
    sessionTitle ||
    (subject === 'calculus' ? '高等数学综合' : '线性代数综合');

  const normQuestion = normalizeDedupText(question);
  const normIdea = normalizeDedupText(correctIdea);
  const normSessionTitle = sessionTitle ? normalizeDedupText(sessionTitle) : '';
  const isTitleFallbackQuestion = Boolean(
    normSessionTitle && normQuestion === normSessionTitle
  );

  const duplicate = existingList.find((item) => {
    if (item.subject !== subject) return false;
    if (normalizeDedupText(item.question) !== normQuestion) return false;
    // 若题干是纯图题回退的会话标题，则同时比对引导要点，避免不同截图题仅因默认标题一致而被误判重复
    if (isTitleFallbackQuestion) {
      return normalizeDedupText(item.correctIdea) === normIdea;
    }
    return true;
  });

  if (duplicate) {
    return {
      added: false,
      item: duplicate,
      totalCount: existingList.length
    };
  }

  const newItem: MistakeItem = {
    id: input.id?.trim() || generateMistakeId(),
    subject,
    topic,
    tags: normalizeTags(input.tags, subject),
    question,
    wrongAttempt: normalizeOptionalString(input.wrongAttempt),
    correctIdea,
    source: input.source,
    sessionTitle,
    relatedExamTitle: normalizeOptionalString(input.relatedExamTitle),
    createdAt: input.createdAt?.trim() || new Date().toISOString(),
    mastered: input.mastered ?? false
  };

  const nextList = [newItem, ...existingList];
  persistMistakes(nextList);

  // 过渡期双写桥：同步增量对齐至 Dexie（同时保留成员 B 在 localStorage 的删改结果）
  void syncMistakesFromLocalStorageToDexie();

  return {
    added: true,
    item: newItem,
    totalCount: nextList.length
  };
}

/**
 * 过渡期反向对齐权威源：
 * 以 localStorage['socraticcalc_mistakes_v1'] 为权威源，增量将成员 B 执行的删除与 mastered 状态切换同步回 Dexie。
 * 在读取错题列表或执行全量 JSON 备份前必须先调用。
 */
export async function syncMistakesFromLocalStorageToDexie(): Promise<
  MistakeItem[]
> {
  const localItems = loadMistakes();
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    return localItems;
  }

  try {
    await db.transaction('rw', db.mistakes, async () => {
      const dexieItems = await db.mistakes.toArray();
      const localMap = new Map<string, MistakeItem>();
      for (const item of localItems) {
        localMap.set(item.id, item);
      }

      const idsToDelete: string[] = [];
      const dexieMap = new Map<string, MistakeItem>();
      for (const row of dexieItems) {
        dexieMap.set(row.id, row);
        if (!localMap.has(row.id)) {
          idsToDelete.push(row.id);
        }
      }

      if (idsToDelete.length > 0) {
        await db.mistakes.bulkDelete(idsToDelete);
      }

      const itemsToUpsert: MistakeItem[] = [];
      for (const localItem of localItems) {
        const existing = dexieMap.get(localItem.id);
        if (!existing || JSON.stringify(existing) !== JSON.stringify(localItem)) {
          itemsToUpsert.push(localItem);
        }
      }

      if (itemsToUpsert.length > 0) {
        await db.mistakes.bulkPut(itemsToUpsert);
      }
    });
  } catch {
    // 忽略 Dexie 同步异常，保证 localStorage 权威源不崩溃
  }

  return localItems;
}

/**
 * 异步读取错题列表（读取前先从 socraticcalc_mistakes_v1 反向对齐回 Dexie）
 */
export async function loadMistakesWithSync(): Promise<MistakeItem[]> {
  return syncMistakesFromLocalStorageToDexie();
}

/**
 * 全量备份恢复专用：将恢复后的错题列表同时写入 localStorage 与 Dexie
 */
export async function replaceAllMistakesFromBackup(
  items: MistakeItem[]
): Promise<MistakeItem[]> {
  const normalized = items
    .map(normalizeMistakeItem)
    .filter((item): item is MistakeItem => item !== null);
  persistMistakes(normalized);

  const ready = await ensureDexieReady();
  if (ready.ok && !ready.fallbackToLocalStorage) {
    await db.transaction('rw', db.mistakes, async () => {
      await db.mistakes.clear();
      if (normalized.length > 0) {
        await db.mistakes.bulkPut(normalized);
      }
    });
  }

  return normalized;
}

/**
 * 获取本地错题本当前收录条数
 */
export function getMistakeCount(): number {
  return loadMistakes().length;
}

/**
 * 将变式单选题题干与 A/B/C/D 选项拼装为自包含 Markdown 文本，
 * 确保在错题本与后续 HTML 复习学案中展示完整可读。
 */
export function formatVariantQuizQuestionForMistake(quiz: {
  question: string;
  options: Record<'A' | 'B' | 'C' | 'D', string>;
}): string {
  return [
    quiz.question.trim(),
    '',
    `- **A.** ${quiz.options.A.trim()}`,
    `- **B.** ${quiz.options.B.trim()}`,
    `- **C.** ${quiz.options.C.trim()}`,
    `- **D.** ${quiz.options.D.trim()}`
  ].join('\n');
}
