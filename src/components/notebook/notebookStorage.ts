/**
 * 成员 B 专属的错题本管理存储层。
 *
 * 唯一权威源仍是共享层 `mistakeStorage.ts` 使用的 localStorage 键
 * `MISTAKES_STORAGE_KEY = 'socraticcalc_mistakes_v1'`：本文件只补充删除、切换已掌握、
 * JSON 导入合并、备份导出与示例注入，不创建第二份数据源，也不直接操作 Dexie。
 */
import type { MistakeItem, MistakeSource } from '../../types/mistake';
import type { SubjectType } from '../../types/rag';
import { MOCK_MISTAKES } from '../../data/mockMistakes';
import {
  MISTAKES_STORAGE_KEY,
  loadMistakes,
  syncMistakesFromLocalStorageToDexie
} from '../../services/mistakeStorage';

export const NOTEBOOK_BACKUP_VERSION = 1;
export const NOTEBOOK_IMPORT_MAX_BYTES = 2 * 1024 * 1024;

export interface NotebookBackupFile {
  app: 'SocraticCalc';
  kind: 'mistakes-backup';
  version: number;
  exportedAt: string;
  count: number;
  mistakes: MistakeItem[];
}

export interface MergeMistakesResult {
  /** 合并后的完整列表（新增项在前，保持原有项相对顺序）。 */
  next: MistakeItem[];
  added: number;
  skipped: number;
  invalid: number;
  /** 导入文件中实际读取到的条目数（含无效/重复）。 */
  total: number;
}

/** 可展示给用户的中文导入错误。 */
export class NotebookImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotebookImportError';
  }
}

function normalizeText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().toLowerCase();
}

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `mistake_import_${crypto.randomUUID()}`;
  }
  return `mistake_import_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function optionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function normalizeSubject(value: unknown): SubjectType | null {
  return value === 'calculus' || value === 'linalg' ? value : null;
}

function normalizeSource(value: unknown): MistakeSource | null {
  if (value === 'variant-wrong' || value === 'manual') return value;
  // 旧备份若没有 source，可按手动收藏迁移；明确写了非法值则判为无效条目。
  return value === undefined ? 'manual' : null;
}

function normalizeTags(value: unknown, subject: SubjectType): string[] {
  if (!Array.isArray(value)) return [subject === 'calculus' ? '高等数学' : '线性代数'];
  const tags: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const cleaned = item.replace(/^#+/, '').trim().slice(0, 30);
    if (cleaned && !tags.includes(cleaned)) tags.push(cleaned);
    if (tags.length >= 6) break;
  }
  return tags.length ? tags : [subject === 'calculus' ? '高等数学' : '线性代数'];
}

/** 把一条未知 JSON 记录规范为冻结契约 MistakeItem；关键字段缺失/类型错误返回 null。 */
export function normalizeImportedMistake(raw: unknown): MistakeItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;
  const subject = normalizeSubject(source.subject);
  const kind = normalizeSource(source.source);
  if (!subject || !kind) return null;
  const question = typeof source.question === 'string' ? source.question.trim() : '';
  const correctIdea = typeof source.correctIdea === 'string' ? source.correctIdea.trim() : '';
  if (!question || !correctIdea) return null;
  const fallbackTopic = subject === 'calculus' ? '高等数学综合' : '线性代数综合';
  const topic = typeof source.topic === 'string' && source.topic.trim() ? source.topic.trim() : fallbackTopic;
  const createdAt = typeof source.createdAt === 'string' && source.createdAt.trim() ? source.createdAt.trim() : new Date().toISOString();
  const id = typeof source.id === 'string' && source.id.trim() ? source.id.trim() : makeId();
  return {
    id,
    subject,
    topic,
    tags: normalizeTags(source.tags, subject),
    question,
    wrongAttempt: optionalString(source.wrongAttempt),
    correctIdea,
    source: kind,
    sessionTitle: optionalString(source.sessionTitle),
    relatedExamTitle: optionalString(source.relatedExamTitle),
    createdAt,
    mastered: source.mastered === true
  };
}

function extractImportEntries(input: unknown): unknown[] {
  let raw: unknown = input;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw) as unknown;
    } catch {
      throw new NotebookImportError('导入失败：文件内容不是有效的 JSON，请确认选择的是错题备份文件。');
    }
  }
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.mistakes)) return obj.mistakes;
    const data = obj.data;
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      const nested = (data as Record<string, unknown>).mistakes;
      if (Array.isArray(nested)) return nested;
    }
    if (Array.isArray(data)) return data;
  }
  throw new NotebookImportError('导入失败：JSON 格式不符合错题备份，应为错题数组或包含 mistakes 列表的对象。');
}

/** 以 JSON 字符串读取文件前的体积校验与解析，错误统一为可展示的中文。 */
export function parseMistakesImportText(text: string): unknown {
  if (typeof text !== 'string') throw new NotebookImportError('导入失败：没有读到文件文本。');
  if (new TextEncoder().encode(text).length > NOTEBOOK_IMPORT_MAX_BYTES) {
    throw new NotebookImportError('导入失败：备份文件超过 2 MB，请拆分后再导入。');
  }
  if (!text.trim()) throw new NotebookImportError('导入失败：文件是空的，请选择正确的错题备份 JSON。');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new NotebookImportError('导入失败：JSON 语法有误（可能少了引号、逗号或括号），原错题本未被修改。');
  }
}

export function saveMistakes(items: MistakeItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MISTAKES_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // 本地存储配额/隐私模式错误不应让错题本白屏；当前会话状态仍可用。
  }
}

/**
 * 校验并合并导入备份：按 id 与「学科 + 规范化题干」去重，不覆盖任何已有记录。
 * 坏条目跳过并计入 invalid，其余合法条目继续合并；根结构错误才抛 NotebookImportError。
 */
export function mergeImportedMistakes(input: unknown, existing: MistakeItem[] = loadMistakes()): MergeMistakesResult {
  const entries = extractImportEntries(input);
  const seenIds = new Set(existing.map((item) => item.id));
  const seenQuestions = new Set(existing.map((item) => `${item.subject}|${normalizeText(item.question)}`));
  const accepted: MistakeItem[] = [];
  let skipped = 0;
  let invalid = 0;
  for (const entry of entries) {
    const item = normalizeImportedMistake(entry);
    if (!item) { invalid += 1; continue; }
    const questionKey = `${item.subject}|${normalizeText(item.question)}`;
    if (seenIds.has(item.id) || seenQuestions.has(questionKey)) { skipped += 1; continue; }
    seenIds.add(item.id);
    seenQuestions.add(questionKey);
    accepted.push(item);
  }
  const next = [...accepted, ...existing];
  if (accepted.length > 0) saveMistakes(next);
  return { next, added: accepted.length, skipped, invalid, total: entries.length };
}

/** 删除指定 id；返回删除后的列表。 */
export function deleteMistakesByIds(ids: Iterable<string>, existing: MistakeItem[] = loadMistakes()): MistakeItem[] {
  const removing = new Set(ids);
  const next = existing.filter((item) => !removing.has(item.id));
  saveMistakes(next);
  return next;
}

/** 切换单题 mastered 状态；返回更新后的完整列表。 */
export function toggleMistakeMastered(id: string, existing: MistakeItem[] = loadMistakes()): MistakeItem[] {
  const next = existing.map((item) => (item.id === id ? { ...item, mastered: !item.mastered } : item));
  saveMistakes(next);
  return next;
}

function hasStoredRaw(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(MISTAKES_STORAGE_KEY);
    return raw !== null && raw.trim() !== '';
  } catch {
    return false;
  }
}

/**
 * 首次打开且本地键完全不存在时载入示例错题。
 * 若用户已经主动删空（存储为 `[]`）或已有真实错题，则绝不自动重新注入，避免覆盖/打扰。
 */
export function seedMockMistakesIfEmpty(): MergeMistakesResult {
  if (hasStoredRaw()) return { next: loadMistakes(), added: 0, skipped: 0, invalid: 0, total: 0 };
  if (typeof window === 'undefined') return { next: [], added: 0, skipped: 0, invalid: 0, total: 0 };
  // 直接写初始示例：此时已确认权威键不存在，不触碰任何真实收录。
  const seeded = MOCK_MISTAKES.map((item) => ({ ...item, tags: [...item.tags] }));
  saveMistakes(seeded);
  return { next: seeded, added: seeded.length, skipped: 0, invalid: 0, total: MOCK_MISTAKES.length };
}

/** 用户主动点击「载入示例错题」：只补充缺失示例，不覆盖/删除真实错题。 */
export function loadMockMistakeExamples(): MergeMistakesResult {
  const existing = loadMistakes();
  const seenIds = new Set(existing.map((item) => item.id));
  const seenQuestions = new Set(existing.map((item) => `${item.subject}|${normalizeText(item.question)}`));
  const candidates = MOCK_MISTAKES.map((item) => ({ ...item, tags: [...item.tags] }));
  const accepted: MistakeItem[] = [];
  let skipped = 0;
  for (const item of candidates) {
    const semantic = `${item.subject}|${normalizeText(item.question)}`;
    if (seenIds.has(item.id) || seenQuestions.has(semantic)) { skipped += 1; continue; }
    seenIds.add(item.id);
    seenQuestions.add(semantic);
    accepted.push(item);
  }
  const next = [...accepted, ...existing];
  if (accepted.length > 0) saveMistakes(next);
  return { next, added: accepted.length, skipped, invalid: 0, total: candidates.length };
}

/** 生成带元信息的 JSON 备份文本（不修改数据）。 */
export function serializeMistakesBackup(items: MistakeItem[], exportedAt: string = new Date().toISOString()): string {
  const backup: NotebookBackupFile = {
    app: 'SocraticCalc',
    kind: 'mistakes-backup',
    version: NOTEBOOK_BACKUP_VERSION,
    exportedAt,
    count: items.length,
    mistakes: items
  };
  return JSON.stringify(backup, null, 2);
}

function timestampForFile(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}`;
}

/** Web/PWA：通过 Blob 下载 JSON 备份。集中在本存储层，UI 不直接操作 a.download。 */
export function downloadMistakesBackup(items: MistakeItem[], now: Date = new Date()): { fileName: string; bytes: number } {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new Error('当前环境不支持浏览器文件下载。');
  }
  const content = serializeMistakesBackup(items, now.toISOString());
  const fileName = `socraticcalc_mistakes_backup_${timestampForFile(now)}.json`;
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return { fileName, bytes: blob.size };
}

/**
 * 每次删除/切换 mastered/导入/恢复后的唯一收口：
 * 严格先 `await syncMistakesFromLocalStorageToDexie()`，再调用成员 A 传入的 `onMistakesMutated()`。
 * Dexie 不可用不应阻断本地错题本，但统计回调一定执行。
 */
export async function notifyMistakesChanged(onMistakesMutated: () => void): Promise<void> {
  try {
    await syncMistakesFromLocalStorageToDexie();
  } catch (error) {
    console.warn('[错题本] Dexie 同步暂不可用，本地 localStorage 权威数据已保存。', error);
  } finally {
    onMistakesMutated();
  }
}
