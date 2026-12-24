import { db, type RagDocRecord } from '../db/database';
import { ensureDexieReady } from '../db/migration';
import {
  classifySubjectFromText,
  loadSubjects
} from '../subjects/subjectStorage';
import type { ExamChunk, ExamDocument, SubjectType } from '../../types/rag';

/**
 * 扩展真题文档类型（不改动冻结契约 src/types/rag.ts）
 */
export type StoredExamDocument = ExamDocument & {
  subjectId?: string;
};
import {
  chunkExamMarkdown,
  extractExamTitle,
  inferSubjectFromContent
} from './chunker';
import { buildPresetExamDocuments } from './presetExams';

export const EXAM_DOCS_STORAGE_KEY = 'socraticcalc_rag_docs_v1';

interface CachedDocChunks {
  rawContent: string;
  subject: SubjectType;
  fileName: string;
  chunks: ExamChunk[];
}

const chunkCache = new Map<string, CachedDocChunks>();

function generateDocId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `exam_${crypto.randomUUID()}`;
  }
  return `exam_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function isValidSubject(value: unknown): value is SubjectType {
  return value === 'calculus' || value === 'linalg';
}

/**
 * 带内存缓存的单卷切片读取，避免重复解析未改动的 Markdown
 */
export function getChunksForDocument(doc: ExamDocument): ExamChunk[] {
  const cached = chunkCache.get(doc.id);
  if (
    cached &&
    cached.rawContent === doc.rawContent &&
    cached.subject === doc.subject &&
    cached.fileName === doc.fileName
  ) {
    return cached.chunks;
  }

  const chunks = chunkExamMarkdown({
    docId: doc.id,
    fileName: doc.fileName,
    subject: doc.subject,
    rawContent: doc.rawContent
  });

  chunkCache.set(doc.id, {
    rawContent: doc.rawContent,
    subject: doc.subject,
    fileName: doc.fileName,
    chunks
  });

  return chunks;
}

/**
 * 聚合全部（或仅已启用 / 指定学科）真题切片
 */
export function getAllExamChunks(
  docs: ExamDocument[],
  options?: { onlyEnabled?: boolean; subject?: SubjectType }
): ExamChunk[] {
  const onlyEnabled = options?.onlyEnabled ?? true;
  const subject = options?.subject;
  const all: ExamChunk[] = [];

  for (const doc of docs) {
    if (onlyEnabled && !doc.enabled) continue;
    if (subject && doc.subject !== subject) continue;
    all.push(...getChunksForDocument(doc));
  }

  return all;
}

export function normalizeExamDocument(raw: unknown): ExamDocument | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const rawContent = typeof obj.rawContent === 'string' ? obj.rawContent : '';
  if (!rawContent.trim()) return null;

  const fileName =
    typeof obj.fileName === 'string' && obj.fileName.trim()
      ? obj.fileName.trim()
      : 'exam.md';
  const subject: SubjectType = isValidSubject(obj.subject)
    ? obj.subject
    : inferSubjectFromContent(rawContent, fileName);
  const id =
    typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : generateDocId();
  const title =
    typeof obj.title === 'string' && obj.title.trim()
      ? obj.title.trim()
      : extractExamTitle(rawContent, fileName);

  const doc: StoredExamDocument = {
    id,
    fileName,
    title,
    subject,
    subjectId:
      typeof obj.subjectId === 'string' && obj.subjectId.trim()
        ? obj.subjectId.trim()
        : undefined,
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : true,
    rawContent,
    chunkCount: 0,
    isPreset: obj.isPreset === true ? true : undefined,
    uploadedAt:
      typeof obj.uploadedAt === 'string' && obj.uploadedAt.trim()
        ? obj.uploadedAt.trim()
        : new Date().toISOString()
  };

  doc.chunkCount = getChunksForDocument(doc).length;
  return doc;
}

export interface SaveExamDocsResult {
  ok: boolean;
  errorMessage?: string;
}

/**
 * 将真题文档数组持久化至 socraticcalc_rag_docs_v1
 */
export function saveExamDocuments(docs: ExamDocument[]): SaveExamDocsResult {
  if (typeof window === 'undefined') {
    return { ok: true };
  }

  try {
    window.localStorage.setItem(EXAM_DOCS_STORAGE_KEY, JSON.stringify(docs));
    return { ok: true };
  } catch {
    return {
      ok: false,
      errorMessage:
        '浏览器本地存储空间不足或当前环境禁用了写入，请删除部分旧试卷后再试。'
    };
  }
}

/**
 * 读取本地真题库；首次加载（或无缓存）自动初始化 2 份内置高数/线代样卷并持久化
 */
export function loadExamDocuments(): ExamDocument[] {
  if (typeof window === 'undefined') {
    return buildPresetExamDocuments();
  }

  try {
    const raw = window.localStorage.getItem(EXAM_DOCS_STORAGE_KEY);
    if (!raw) {
      const presets = buildPresetExamDocuments();
      saveExamDocuments(presets);
      return presets;
    }

    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      throw new Error('Invalid exam documents payload');
    }

    const normalized = parsed
      .map(normalizeExamDocument)
      .filter((doc): doc is ExamDocument => doc !== null);

    if (normalized.length === 0) {
      const presets = buildPresetExamDocuments();
      saveExamDocuments(presets);
      return presets;
    }

    return normalized;
  } catch {
    const presets = buildPresetExamDocuments();
    saveExamDocuments(presets);
    return presets;
  }
}

export type ImportMarkdownExamResult =
  | {
      ok: true;
      nextDocs: ExamDocument[];
      addedDoc: ExamDocument;
      chunks: ExamChunk[];
      inferredSubject: boolean;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * 导入本地 Markdown 真题卷：支持手动指定学科或自动按内容推断高数/线代，自动切片并持久化
 */
export function importMarkdownExam(
  docs: ExamDocument[],
  params: {
    fileName: string;
    rawContent: string;
    subjectMode: 'auto' | SubjectType;
  }
): ImportMarkdownExamResult {
  const trimmed = params.rawContent.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: `文件「${params.fileName}」内容为空，请上传包含题目的 Markdown 文件。`
    };
  }

  const subject: SubjectType =
    params.subjectMode === 'auto'
      ? inferSubjectFromContent(params.rawContent, params.fileName)
      : params.subjectMode;

  const id = generateDocId();
  const title = extractExamTitle(params.rawContent, params.fileName);

  const chunks = chunkExamMarkdown({
    docId: id,
    fileName: params.fileName,
    subject,
    rawContent: params.rawContent
  });

  if (chunks.length === 0) {
    return {
      ok: false,
      error: `未能从「${params.fileName}」解析出有效题目，请确认使用 ## / ### 标题或题号分隔题目。`
    };
  }

  const addedDoc: ExamDocument = {
    id,
    fileName: params.fileName,
    title,
    subject,
    enabled: true,
    rawContent: params.rawContent,
    chunkCount: chunks.length,
    isPreset: false,
    uploadedAt: new Date().toISOString()
  };

  chunkCache.set(addedDoc.id, {
    rawContent: addedDoc.rawContent,
    subject: addedDoc.subject,
    fileName: addedDoc.fileName,
    chunks
  });

  const nextDocs = [addedDoc, ...docs];
  const saved = saveExamDocuments(nextDocs);
  if (!saved.ok) {
    chunkCache.delete(addedDoc.id);
    return {
      ok: false,
      error: saved.errorMessage ?? '保存试卷失败，请稍后重试。'
    };
  }

  return {
    ok: true,
    nextDocs,
    addedDoc,
    chunks,
    inferredSubject: params.subjectMode === 'auto'
  };
}

/**
 * 切换单份试卷的启用/停用状态并持久化
 */
export function toggleExamDocumentEnabled(
  docs: ExamDocument[],
  docId: string
): ExamDocument[] {
  const nextDocs = docs.map((doc) =>
    doc.id === docId ? { ...doc, enabled: !doc.enabled } : doc
  );
  saveExamDocuments(nextDocs);
  return nextDocs;
}

/**
 * 删除用户自传试卷（内置样卷受保护，允许停用或恢复默认）
 */
export function deleteExamDocument(
  docs: ExamDocument[],
  docId: string
): ExamDocument[] {
  const target = docs.find((doc) => doc.id === docId);
  if (!target || target.isPreset) {
    return docs;
  }

  chunkCache.delete(docId);
  const nextDocs = docs.filter((doc) => doc.id !== docId);
  saveExamDocuments(nextDocs);
  return nextDocs;
}

/**
 * 恢复默认样卷：重置 2 份内置样卷为默认内容与启用状态，同时保留用户自传的 .md 真题卷
 */
export function restorePresetExamDocuments(docs: ExamDocument[]): ExamDocument[] {
  const presets = buildPresetExamDocuments();
  const presetIdSet = new Set(presets.map((p) => p.id));
  const customDocs = docs.filter((doc) => !doc.isPreset && !presetIdSet.has(doc.id));

  for (const preset of presets) {
    chunkCache.delete(preset.id);
    getChunksForDocument(preset);
  }

  const nextDocs = [...customDocs, ...presets];
  saveExamDocuments(nextDocs);
  return nextDocs;
}

function toRagDocRecord(doc: StoredExamDocument): RagDocRecord {
  return {
    ...doc,
    subjectId: doc.subjectId,
    updatedAt: doc.uploadedAt || new Date().toISOString()
  };
}

/**
 * 异步将真题文档同步至 Dexie（保留 chunkCache 联动，取消 512 KB 限制）
 */
export async function saveExamDocumentsAsync(
  docs: ExamDocument[]
): Promise<SaveExamDocsResult> {
  if (typeof window === 'undefined') {
    return { ok: true };
  }

  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    return saveExamDocuments(docs);
  }

  try {
    const nextIds = new Set(docs.map((d) => d.id));
    await db.transaction('rw', db.ragDocs, async () => {
      const existingIds = await db.ragDocs.toCollection().primaryKeys();
      const deletedIds = existingIds.filter((id) => !nextIds.has(id));
      if (deletedIds.length > 0) {
        await db.ragDocs.bulkDelete(deletedIds);
      }
      if (docs.length > 0) {
        await db.ragDocs.bulkPut(docs.map(toRagDocRecord));
      }
    });
    return { ok: true };
  } catch {
    return {
      ok: false,
      errorMessage: 'IndexedDB 写入真题库失败，请稍后重试。'
    };
  }
}

/**
 * 异步从 Dexie 读取真题库（等待迁移完成；仅当库中真正空表时初始化 2 份预置样卷）
 */
export async function loadExamDocumentsAsync(): Promise<ExamDocument[]> {
  if (typeof window === 'undefined') {
    return buildPresetExamDocuments();
  }

  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    return loadExamDocuments();
  }

  try {
    const records = await db.ragDocs.toArray();
    const normalized = records
      .map(normalizeExamDocument)
      .filter((doc): doc is ExamDocument => doc !== null)
      .sort(
        (a, b) =>
          new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime()
      );

    if (normalized.length === 0) {
      const presets = buildPresetExamDocuments();
      await saveExamDocumentsAsync(presets);
      return presets;
    }

    return normalized;
  } catch {
    return loadExamDocuments();
  }
}

export async function importMarkdownExamAsync(
  docs: StoredExamDocument[],
  params: {
    fileName: string;
    rawContent: string;
    subjectMode: 'auto' | SubjectType;
    subjectId?: string;
  }
): Promise<ImportMarkdownExamResult> {
  const trimmed = params.rawContent.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: `文件「${params.fileName}」内容为空，请上传包含题目的 Markdown 文件。`
    };
  }

  const autoClassified =
    params.subjectMode === 'auto'
      ? classifySubjectFromText(params.rawContent, loadSubjects(), params.fileName)
      : {
          subject: params.subjectMode,
          subjectId: params.subjectId?.trim() || params.subjectMode
        };
  const subject: SubjectType = autoClassified.subject;
  const subjectId = params.subjectId?.trim() || autoClassified.subjectId;

  const id = generateDocId();
  const title = extractExamTitle(params.rawContent, params.fileName);

  const chunks = chunkExamMarkdown({
    docId: id,
    fileName: params.fileName,
    subject,
    rawContent: params.rawContent
  });

  if (chunks.length === 0) {
    return {
      ok: false,
      error: `未能从「${params.fileName}」解析出有效题目，请确认使用 ## / ### 标题或题号分隔题目。`
    };
  }

  const addedDoc: StoredExamDocument = {
    id,
    fileName: params.fileName,
    title,
    subject,
    subjectId,
    enabled: true,
    rawContent: params.rawContent,
    chunkCount: chunks.length,
    isPreset: false,
    uploadedAt: new Date().toISOString()
  };

  chunkCache.set(addedDoc.id, {
    rawContent: addedDoc.rawContent,
    subject: addedDoc.subject,
    fileName: addedDoc.fileName,
    chunks
  });

  const nextDocs = [addedDoc, ...docs];
  const saved = await saveExamDocumentsAsync(nextDocs);
  if (!saved.ok) {
    chunkCache.delete(addedDoc.id);
    return {
      ok: false,
      error: saved.errorMessage ?? '保存试卷失败，请稍后重试。'
    };
  }

  return {
    ok: true,
    nextDocs,
    addedDoc,
    chunks,
    inferredSubject: params.subjectMode === 'auto'
  };
}

export async function toggleExamDocumentEnabledAsync(
  docs: ExamDocument[],
  docId: string
): Promise<ExamDocument[]> {
  const nextDocs = docs.map((doc) =>
    doc.id === docId ? { ...doc, enabled: !doc.enabled } : doc
  );
  await saveExamDocumentsAsync(nextDocs);
  return nextDocs;
}

export async function deleteExamDocumentAsync(
  docs: ExamDocument[],
  docId: string
): Promise<ExamDocument[]> {
  const target = docs.find((doc) => doc.id === docId);
  if (!target || target.isPreset) {
    return docs;
  }

  chunkCache.delete(docId);
  const nextDocs = docs.filter((doc) => doc.id !== docId);
  await saveExamDocumentsAsync(nextDocs);
  return nextDocs;
}

export async function restorePresetExamDocumentsAsync(
  docs: ExamDocument[]
): Promise<ExamDocument[]> {
  const presets = buildPresetExamDocuments();
  const presetIdSet = new Set(presets.map((p) => p.id));
  const customDocs = docs.filter((doc) => !doc.isPreset && !presetIdSet.has(doc.id));

  for (const preset of presets) {
    chunkCache.delete(preset.id);
    getChunksForDocument(preset);
  }

  const nextDocs = [...customDocs, ...presets];
  await saveExamDocumentsAsync(nextDocs);
  return nextDocs;
}

export type CreateStudyDocResult =
  | { ok: true; doc: ExamDocument; chunks: ExamChunk[] }
  | { ok: false; error: string };

/**
 * 由 Agent 受控工具 create_study_doc 沉淀学习笔记：
 * - 自动补齐 # / ## 标题与可选考点标签，保证立即可被 RAG 分块与检索命中
 * - 同步写入 chunkCache 与 Dexie ragDocs
 */
export async function createStudyDocAsync(params: {
  title: string;
  markdown: string;
  tags?: string[];
  subjectMode?: 'auto' | SubjectType;
  subjectId?: string;
}): Promise<CreateStudyDocResult> {
  const cleanTitle = params.title.trim() || '未命名学习笔记';
  const rawBody = params.markdown.replace(/\r\n/g, '\n').trim();
  if (!rawBody) {
    return { ok: false, error: '学习笔记正文不能为空。' };
  }

  const lines: string[] = [];
  const hasH1 = /^#\s+.+/m.test(rawBody);
  const hasH2OrH3 = /^#{2,3}\s+.+/m.test(rawBody);
  const cleanTags = (params.tags ?? [])
    .map((t) => t.trim().replace(/^#/, ''))
    .filter(Boolean)
    .slice(0, 6);

  if (!hasH1) {
    lines.push(`# ${cleanTitle}`);
    lines.push('');
  }
  if (!hasH2OrH3) {
    lines.push(`## ${cleanTitle}`);
    lines.push('');
  }
  if (
    cleanTags.length > 0 &&
    !/(?:考点标签|核心考点|考点|标签|Tags?)\s*[:：]/i.test(rawBody)
  ) {
    lines.push(`- 考点标签：${cleanTags.join('、')}`);
    lines.push('');
  }
  lines.push(rawBody);

  const normalizedMarkdown = lines.join('\n').trim();
  const safeFileBase = cleanTitle
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  const fileName = `${safeFileBase || 'study-note'}.md`;

  const docs = await loadExamDocumentsAsync();
  const res = await importMarkdownExamAsync(docs, {
    fileName,
    rawContent: normalizedMarkdown,
    subjectMode: params.subjectMode ?? 'auto',
    subjectId: params.subjectId
  });

  if (!res.ok) {
    return { ok: false, error: res.error };
  }

  return {
    ok: true,
    doc: res.addedDoc,
    chunks: res.chunks
  };
}

export async function updateExamDocumentSubjectAsync(
  docs: StoredExamDocument[],
  docId: string,
  subject: SubjectType,
  subjectId?: string
): Promise<StoredExamDocument[]> {
  const nextDocs = docs.map((doc) =>
    doc.id === docId
      ? {
          ...doc,
          subject,
          subjectId: subjectId?.trim() || subject
        }
      : doc
  );
  chunkCache.delete(docId);
  await saveExamDocumentsAsync(nextDocs);
  return nextDocs;
}

/**
 * 按 ID 删除用户/Agent 创建的学习笔记（拒绝删除内置样卷）：
 * 同步清理 Dexie ragDocs 与模块私有 chunkCache
 */
export async function deleteStudyDocByIdAsync(docId: string): Promise<boolean> {
  if (!docId) return false;
  const docs = await loadExamDocumentsAsync();
  const target = docs.find((d) => d.id === docId);
  if (!target || target.isPreset) {
    return false;
  }

  chunkCache.delete(docId);
  const nextDocs = docs.filter((d) => d.id !== docId);
  const saved = await saveExamDocumentsAsync(nextDocs);
  return saved.ok;
}

export type MutateExamDocResult =
  | {
      ok: true;
      doc: StoredExamDocument;
      previous: { title: string; fileName: string; rawContent: string };
      chunkCount: number;
    }
  | { ok: false; error: string };

/**
 * 重命名用户/Agent 知识库文档（保护内置预置样卷不可改）。
 */
export async function renameExamDocumentAsync(
  docId: string,
  nextTitle: string
): Promise<MutateExamDocResult> {
  const cleanTitle = nextTitle.trim().slice(0, 60);
  if (!cleanTitle) {
    return { ok: false, error: '文档新标题不能为空。' };
  }
  const docs = await loadExamDocumentsAsync();
  const target = docs.find((d) => d.id === docId);
  if (!target) {
    return { ok: false, error: '未找到指定知识库文档。' };
  }
  if (target.isPreset) {
    return { ok: false, error: '内置预置真题样卷不支持重命名。' };
  }

  const previous = {
    title: target.title,
    fileName: target.fileName,
    rawContent: target.rawContent
  };
  const safeBase = cleanTitle
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  const nextFileName = `${safeBase || 'study-note'}.md`;

  // 若正文首行是 # 标题，同步更新首行标题保持一致
  const nextRawContent = /^#\s+.+/m.test(target.rawContent)
    ? target.rawContent.replace(/^#\s+.+/m, `# ${cleanTitle}`)
    : target.rawContent;

  const chunks = chunkExamMarkdown({
    docId: target.id,
    fileName: nextFileName,
    rawContent: nextRawContent,
    subject: target.subject
  });

  const updatedDoc: StoredExamDocument = {
    ...target,
    title: cleanTitle,
    fileName: nextFileName,
    rawContent: nextRawContent,
    chunkCount: chunks.length
  };
  const nextDocs = docs.map((d) => (d.id === docId ? updatedDoc : d));
  chunkCache.delete(docId);
  await saveExamDocumentsAsync(nextDocs);

  return {
    ok: true,
    doc: updatedDoc,
    previous,
    chunkCount: chunks.length
  };
}

/**
 * 编辑或追加用户/Agent 知识库文档正文（保护内置预置样卷不可改），并同步重算题块与清理缓存。
 */
export async function updateExamDocumentContentAsync(params: {
  docId: string;
  markdown: string;
  mode?: 'replace' | 'append';
  titleOverride?: string;
  fileNameOverride?: string;
}): Promise<MutateExamDocResult> {
  const { docId, markdown, mode = 'replace', titleOverride, fileNameOverride } = params;
  const cleanBody = markdown.replace(/\r\n/g, '\n').trim();
  if (!cleanBody) {
    return { ok: false, error: '更新的文档正文不能为空。' };
  }

  const docs = await loadExamDocumentsAsync();
  const target = docs.find((d) => d.id === docId);
  if (!target) {
    return { ok: false, error: '未找到指定知识库文档。' };
  }
  if (target.isPreset) {
    return { ok: false, error: '内置预置真题样卷不支持修改正文。' };
  }

  const previous = {
    title: target.title,
    fileName: target.fileName,
    rawContent: target.rawContent
  };

  const nextRawContent =
    mode === 'append'
      ? `${target.rawContent.trimEnd()}\n\n${cleanBody}`
      : cleanBody;
  const nextTitle = titleOverride?.trim() || target.title;
  const nextFileName = fileNameOverride?.trim() || target.fileName;

  const chunks = chunkExamMarkdown({
    docId: target.id,
    fileName: nextFileName,
    rawContent: nextRawContent,
    subject: target.subject
  });

  const updatedDoc: StoredExamDocument = {
    ...target,
    title: nextTitle,
    fileName: nextFileName,
    rawContent: nextRawContent,
    chunkCount: chunks.length
  };
  const nextDocs = docs.map((d) => (d.id === docId ? updatedDoc : d));
  chunkCache.delete(docId);
  await saveExamDocumentsAsync(nextDocs);

  return {
    ok: true,
    doc: updatedDoc,
    previous,
    chunkCount: chunks.length
  };
}
