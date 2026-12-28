import {
  normalizeExamCourse,
  normalizeQuestionStatus,
  type ExamSet,
  type ExamSetWithStats,
  type QuestionItem,
  type QuestionStatus
} from '../../types/examSet';
import type { SubjectType } from '../../types/rag';
import {
  classifySubjectFromText,
  loadSubjects
} from '../subjects/subjectStorage';
import { generateAssetId } from './assets';
import { db, type AssetRecord } from './database';
import { ensureDexieReady } from './migration';

export const DEMO_EXAM_SET_ID = 'examset_demo_calculus_v2';

function generateExamId(prefix: 'examset' | 'q'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function normalizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const tags: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (trimmed && !tags.includes(trimmed)) {
      tags.push(trimmed);
    }
    if (tags.length >= 12) break;
  }
  return tags;
}

export function normalizeExamSetRecord(raw: unknown): ExamSet | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
  const title =
    typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : '';
  if (!id || !title) return null;

  const now = new Date().toISOString();
  const createdAt =
    typeof obj.createdAt === 'string' && obj.createdAt.trim()
      ? obj.createdAt.trim()
      : now;
  const updatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
      ? obj.updatedAt.trim()
      : createdAt;

  return {
    id,
    title,
    course: normalizeExamCourse(obj.course),
    subjectId:
      typeof obj.subjectId === 'string' && obj.subjectId.trim()
        ? obj.subjectId.trim()
        : undefined,
    year:
      typeof obj.year === 'string' && obj.year.trim()
        ? obj.year.trim()
        : undefined,
    tags: normalizeTags(obj.tags),
    isDemo: obj.isDemo === true ? true : undefined,
    createdAt,
    updatedAt
  };
}

export function normalizeQuestionRecord(raw: unknown): QuestionItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
  const examSetId =
    typeof obj.examSetId === 'string' && obj.examSetId.trim()
      ? obj.examSetId.trim()
      : '';
  const assetId =
    typeof obj.assetId === 'string' && obj.assetId.trim()
      ? obj.assetId.trim()
      : '';
  if (!id || !examSetId) return null;

  const now = new Date().toISOString();
  const createdAt =
    typeof obj.createdAt === 'string' && obj.createdAt.trim()
      ? obj.createdAt.trim()
      : now;
  const updatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
      ? obj.updatedAt.trim()
      : createdAt;

  const extractedText =
    typeof obj.extractedText === 'string' && obj.extractedText.trim()
      ? obj.extractedText.trim()
      : typeof obj.prompt === 'string' && obj.prompt.trim()
        ? obj.prompt.trim()
        : undefined;

  return {
    id,
    examSetId,
    order:
      typeof obj.order === 'number' && Number.isFinite(obj.order)
        ? obj.order
        : 1,
    label:
      typeof obj.label === 'string' && obj.label.trim()
        ? obj.label.trim()
        : '第 1 题',
    assetId,
    extractedText,
    status: normalizeQuestionStatus(obj.status),
    sessionId:
      typeof obj.sessionId === 'string' && obj.sessionId.trim()
        ? obj.sessionId.trim()
        : undefined,
    createdAt,
    updatedAt
  };
}

export async function listExamSets(): Promise<ExamSet[]> {
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    return [];
  }
  const rows = await db.examSets.toArray();
  return rows
    .map(normalizeExamSetRecord)
    .filter((item): item is ExamSet => item !== null)
    .sort(
      (a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
}

export async function listExamSetsWithStats(): Promise<ExamSetWithStats[]> {
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    return [];
  }

  const [rawSets, rawQuestions] = await Promise.all([
    db.examSets.toArray(),
    db.questions.toArray()
  ]);

  const countsBySet = new Map<
    string,
    { total: number; done: number; stuck: number; todo: number }
  >();

  for (const rawQ of rawQuestions) {
    const q = normalizeQuestionRecord(rawQ);
    if (!q) continue;
    const entry = countsBySet.get(q.examSetId) ?? {
      total: 0,
      done: 0,
      stuck: 0,
      todo: 0
    };
    entry.total += 1;
    if (q.status === 'done') entry.done += 1;
    else if (q.status === 'stuck') entry.stuck += 1;
    else entry.todo += 1;
    countsBySet.set(q.examSetId, entry);
  }

  return rawSets
    .map(normalizeExamSetRecord)
    .filter((item): item is ExamSet => item !== null)
    .sort(
      (a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    )
    .map((examSet) => {
      const counts = countsBySet.get(examSet.id) ?? {
        total: 0,
        done: 0,
        stuck: 0,
        todo: 0
      };
      return {
        ...examSet,
        totalCount: counts.total,
        doneCount: counts.done,
        stuckCount: counts.stuck,
        todoCount: counts.todo
      };
    });
}

export async function getExamSet(id: string): Promise<ExamSet | undefined> {
  if (!id) return undefined;
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) return undefined;
  const raw = await db.examSets.get(id);
  return normalizeExamSetRecord(raw) ?? undefined;
}

export async function createExamSet(input: {
  title: string;
  course: SubjectType;
  subjectId?: string;
  year?: string;
  tags?: string[];
  isDemo?: boolean;
}): Promise<ExamSet> {
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    throw new Error('当前环境不支持 IndexedDB，无法保存试卷。');
  }

  const now = new Date().toISOString();
  const normalizedCourse = normalizeExamCourse(input.course);
  const autoClassified = input.subjectId
    ? { subject: normalizedCourse, subjectId: input.subjectId.trim() }
    : classifySubjectFromText(
        `${input.title} ${(input.tags ?? []).join(' ')}`,
        loadSubjects()
      );
  const record: ExamSet = {
    id: generateExamId('examset'),
    title: input.title.trim() || '未命名期末试卷',
    course: input.subjectId ? normalizedCourse : autoClassified.subject,
    subjectId: input.subjectId?.trim() || autoClassified.subjectId,
    year: input.year?.trim() || undefined,
    tags: normalizeTags(input.tags ?? []),
    isDemo: input.isDemo ? true : undefined,
    createdAt: now,
    updatedAt: now
  };

  await db.examSets.put(record);
  return record;
}

export async function updateExamSet(
  id: string,
  patch: Partial<Pick<ExamSet, 'title' | 'course' | 'subjectId' | 'year' | 'tags'>>
): Promise<ExamSet | undefined> {
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) return undefined;

  const existing = await getExamSet(id);
  if (!existing) return undefined;

  const updated: ExamSet = {
    ...existing,
    title:
      typeof patch.title === 'string' && patch.title.trim()
        ? patch.title.trim()
        : existing.title,
    course:
      patch.course !== undefined
        ? normalizeExamCourse(patch.course)
        : existing.course,
    subjectId:
      'subjectId' in patch
        ? patch.subjectId?.trim() || undefined
        : existing.subjectId,
    year:
      patch.year !== undefined
        ? patch.year.trim() || undefined
        : existing.year,
    tags: patch.tags !== undefined ? normalizeTags(patch.tags) : existing.tags,
    updatedAt: new Date().toISOString()
  };

  await db.examSets.put(updated);
  return updated;
}

export async function deleteExamSet(id: string): Promise<void> {
  if (!id) return;
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) return;

  await db.transaction(
    'rw',
    [db.examSets, db.questions, db.assets, db.sessions],
    async () => {
      const childQuestions = await db.questions
        .where('examSetId')
        .equals(id)
        .toArray();
      const questionIds = childQuestions.map((q) => q.id);
      const assetIds = childQuestions
        .map((q) => q.assetId)
        .filter((aid): aid is string => Boolean(aid));

      if (assetIds.length > 0) {
        await db.assets.bulkDelete(assetIds);
      }
      for (const qId of questionIds) {
        await db.assets.where('questionId').equals(qId).delete();
      }
      if (questionIds.length > 0) {
        await db.questions.bulkDelete(questionIds);
      }

      const linkedSessions = await db.sessions
        .where('examSetId')
        .equals(id)
        .toArray();
      if (linkedSessions.length > 0) {
        await db.sessions.bulkPut(
          linkedSessions.map((sess) => ({
            ...sess,
            examSetId: undefined,
            questionId: undefined
          }))
        );
      }

      await db.examSets.delete(id);
    }
  );
}

export async function listQuestionsByExamSet(
  examSetId: string
): Promise<QuestionItem[]> {
  if (!examSetId) return [];
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) return [];

  const rows = await db.questions.where('examSetId').equals(examSetId).toArray();
  return rows
    .map(normalizeQuestionRecord)
    .filter((item): item is QuestionItem => item !== null)
    .sort((a, b) => {
      if (a.order !== b.order) return a.order - b.order;
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    });
}

export async function getQuestion(id: string): Promise<QuestionItem | undefined> {
  if (!id) return undefined;
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) return undefined;
  const raw = await db.questions.get(id);
  return normalizeQuestionRecord(raw) ?? undefined;
}

export async function addQuestionsBatch(
  examSetId: string,
  items: Array<{
    label: string;
    blob: Blob;
    width?: number;
    height?: number;
    extractedText?: string;
    status?: QuestionStatus;
  }>
): Promise<QuestionItem[]> {
  if (items.length === 0) return [];
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    throw new Error('当前环境不支持 IndexedDB，无法归档题目。');
  }

  const now = new Date().toISOString();
  const existing = await listQuestionsByExamSet(examSetId);
  const maxOrder = existing.reduce((max, q) => Math.max(max, q.order), 0);

  const assetRecords: AssetRecord[] = [];
  const questionRecords: QuestionItem[] = [];

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const qId = generateExamId('q');
    const assetId = generateAssetId();
    const order = maxOrder + i + 1;

    assetRecords.push({
      id: assetId,
      questionId: qId,
      mimeType: item.blob.type || 'image/jpeg',
      size: item.blob.size,
      width: item.width,
      height: item.height,
      blob: item.blob,
      createdAt: now
    });

    questionRecords.push({
      id: qId,
      examSetId,
      order,
      label: item.label.trim() || `第 ${order} 题`,
      assetId,
      extractedText: item.extractedText?.trim() || undefined,
      status: item.status ?? 'todo',
      createdAt: now,
      updatedAt: now
    });
  }

  await db.transaction(
    'rw',
    [db.examSets, db.questions, db.assets],
    async () => {
      await db.assets.bulkPut(assetRecords);
      await db.questions.bulkPut(questionRecords);
      const examSet = await db.examSets.get(examSetId);
      if (examSet) {
        await db.examSets.put({ ...examSet, updatedAt: now });
      }
    }
  );

  return questionRecords;
}

export async function updateQuestion(
  id: string,
  patch: Partial<
    Pick<QuestionItem, 'label' | 'order' | 'extractedText' | 'status' | 'sessionId'>
  >
): Promise<QuestionItem | undefined> {
  if (!id) return undefined;
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) return undefined;

  const existing = await getQuestion(id);
  if (!existing) return undefined;

  const now = new Date().toISOString();
  const updated: QuestionItem = {
    ...existing,
    label:
      typeof patch.label === 'string' && patch.label.trim()
        ? patch.label.trim()
        : existing.label,
    order:
      typeof patch.order === 'number' && Number.isFinite(patch.order)
        ? patch.order
        : existing.order,
    extractedText:
      patch.extractedText !== undefined
        ? patch.extractedText.trim() || undefined
        : existing.extractedText,
    status:
      patch.status !== undefined
        ? normalizeQuestionStatus(patch.status)
        : existing.status,
    sessionId:
      'sessionId' in patch
        ? patch.sessionId?.trim() || undefined
        : existing.sessionId,
    updatedAt: now
  };

  await db.transaction('rw', [db.questions, db.examSets], async () => {
    await db.questions.put(updated);
    const examSet = await db.examSets.get(existing.examSetId);
    if (examSet) {
      await db.examSets.put({ ...examSet, updatedAt: now });
    }
  });

  return updated;
}

export async function deleteQuestion(id: string): Promise<void> {
  if (!id) return;
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) return;

  await db.transaction(
    'rw',
    [db.examSets, db.questions, db.assets, db.sessions],
    async () => {
      const existing = await db.questions.get(id);
      const norm = normalizeQuestionRecord(existing);
      if (norm?.assetId) {
        await db.assets.delete(norm.assetId);
      }
      await db.assets.where('questionId').equals(id).delete();

      const linkedSessions = await db.sessions
        .where('questionId')
        .equals(id)
        .toArray();
      if (linkedSessions.length > 0) {
        await db.sessions.bulkPut(
          linkedSessions.map((sess) => ({
            ...sess,
            examSetId: undefined,
            questionId: undefined
          }))
        );
      }

      await db.questions.delete(id);

      if (norm) {
        const examSet = await db.examSets.get(norm.examSetId);
        if (examSet) {
          await db.examSets.put({
            ...examSet,
            updatedAt: new Date().toISOString()
          });
        }
      }
    }
  );
}
