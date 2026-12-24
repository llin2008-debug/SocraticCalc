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
import { dataUrlToBlob, generateAssetId } from './assets';
import { db, type AssetRecord } from './database';
import { ensureDexieReady } from './migration';

export const DEMO_EXAM_SET_ID = 'examset_demo_calculus_v2';

export const DEMO_PRESET_OCR_TEXTS: readonly string[] = [
  '求不定积分（$|x| > 1$）：\n\n$$\n\\int \\frac{dx}{x\\sqrt{x^2 - 1}}\n$$',
  '计算不定积分：\n\n$$\n\\int x \\arctan x \\, dx\n$$',
  '求未定式极限：\n\n$$\n\\lim_{x \\to 0} \\frac{x - \\sin x}{x^2 \\ln(1+x)}\n$$'
];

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

async function canvasToJpegBlob(
  canvas: HTMLCanvasElement,
  quality = 0.86
): Promise<Blob> {
  const viaToBlob = await new Promise<Blob | null>((resolve) => {
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality);
    } else {
      resolve(null);
    }
  });
  if (viaToBlob) return viaToBlob;
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  return dataUrlToBlob(dataUrl).blob;
}

async function renderDemoQuestionCardBlob(params: {
  badge: string;
  title: string;
  formulaMain: string;
  subText: string;
}): Promise<{ blob: Blob; width: number; height: number }> {
  const width = 880;
  const height = 400;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable');
    }

    // 学术笔记本纯白底 + 浅网格线
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = '#F1F5F9';
    ctx.lineWidth = 1;
    for (let x = 40; x < width; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 40; y < height; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 2;
    ctx.strokeRect(20, 20, width - 40, height - 40);

    // 徽章
    ctx.fillStyle = '#EEF2FF';
    ctx.fillRect(48, 46, 220, 34);
    ctx.fillStyle = '#4338CA';
    ctx.font = '600 18px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(params.badge, 62, 69);

    // 标题
    ctx.fillStyle = '#0F172A';
    ctx.font = '700 28px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(params.title, 48, 128);

    // 数学主表达式（清晰排版）
    ctx.fillStyle = '#1E293B';
    ctx.font = '600 34px "Cambria Math", "Times New Roman", serif';
    ctx.fillText(params.formulaMain, 48, 225);

    // 题注提示
    ctx.fillStyle = '#64748B';
    ctx.font = '400 20px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(params.subText, 48, 325);

    const blob = await canvasToJpegBlob(canvas, 0.86);
    return { blob, width, height };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * 为演示模式生成一个单页双题示例卷图片文件，方便零 PDF 环境直接体验框选切题
 */
export async function createDemoFullExamPageBlob(): Promise<File> {
  const width = 1000;
  const height = 1280;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('无法初始化演示试卷画布。');
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = '#0F172A';
    ctx.font = '700 30px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('2026 高等数学（上）期末模拟试卷（演示页）', 72, 92);

    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(72, 124);
    ctx.lineTo(width - 72, 124);
    ctx.stroke();

    // 第 1 题区域
    ctx.strokeStyle = '#E2E8F0';
    ctx.strokeRect(72, 175, width - 144, 380);
    ctx.fillStyle = '#1E293B';
    ctx.font = '600 24px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('一、计算题（每小题 10 分）', 96, 224);
    ctx.font = '400 26px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('1. 求不定积分：', 96, 290);
    ctx.font = '600 34px "Cambria Math", "Times New Roman", serif';
    ctx.fillText('∫ dx / ( x · √(x² - 1) )   (|x| > 1)', 150, 380);
    ctx.fillStyle = '#64748B';
    ctx.font = '400 20px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('（提示：可用框选工具框出本题）', 96, 510);

    // 第 2 题区域
    ctx.strokeStyle = '#E2E8F0';
    ctx.strokeRect(72, 625, width - 144, 420);
    ctx.fillStyle = '#1E293B';
    ctx.font = '400 26px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('2. 求未定式极限：', 96, 695);
    ctx.font = '600 34px "Cambria Math", "Times New Roman", serif';
    ctx.fillText('lim (x → 0) [ x - sin(x) ] / [ x² · ln(1 + x) ]', 150, 795);
    ctx.fillStyle = '#64748B';
    ctx.font = '400 20px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('（提示：可连续框选第 2 题并批量归档）', 96, 985);

    const blob = await canvasToJpegBlob(canvas, 0.88);
    return new File([blob], 'demo-calculus-exam-page.jpg', {
      type: 'image/jpeg'
    });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

let demoSeedPromise: Promise<boolean> | null = null;

/**
 * 在 demoMode: true 且本地 examSets 为空时，自动写入 1 套开箱即用的高等数学期末模拟卷（3 道经典微积分题）
 */
export async function ensureDemoExamSet(demoMode: boolean): Promise<boolean> {
  if (!demoMode || typeof window === 'undefined') {
    return false;
  }
  if (demoSeedPromise) {
    return demoSeedPromise;
  }

  demoSeedPromise = (async () => {
    const ready = await ensureDexieReady();
    if (!ready.ok || ready.fallbackToLocalStorage) {
      return false;
    }

    const existingCount = await db.examSets.count();
    if (existingCount > 0) {
      return false;
    }

    const now = new Date().toISOString();
    const demoSet: ExamSet = {
      id: DEMO_EXAM_SET_ID,
      title: '高等数学期末模拟卷（演示）',
      course: 'calculus',
      year: '2026',
      tags: ['微积分', '不定积分', '极限', '演示样卷'],
      isDemo: true,
      createdAt: now,
      updatedAt: now
    };

    const specs = [
      {
        label: '第 1 题 · 根式不定积分',
        badge: '高数模拟 · 第 1 题',
        title: '计算下列不定积分（|x| > 1）：',
        formulaMain: '∫ dx / ( x · √(x² - 1) )',
        subText: '考点：倒代换 / 正割三角换元、定义域绝对值与 +C 检查',
        extractedText: DEMO_PRESET_OCR_TEXTS[0]
      },
      {
        label: '第 2 题 · 分部积分',
        badge: '高数模拟 · 第 2 题',
        title: '计算下列不定积分：',
        formulaMain: '∫ x · arctan(x) dx',
        subText: '考点：反对幂指三分部积分、巧补常数凑微分约分',
        extractedText: DEMO_PRESET_OCR_TEXTS[1]
      },
      {
        label: '第 3 题 · 泰勒求极限',
        badge: '高数模拟 · 第 3 题',
        title: '求下列 0/0 型未定式极限：',
        formulaMain: 'lim (x → 0) [ x - sin(x) ] / [ x² · ln(1 + x) ]',
        subText: '考点：等价无穷小乘除适用条件、加减项泰勒展开到 x³ 阶',
        extractedText: DEMO_PRESET_OCR_TEXTS[2]
      }
    ];

    const assetRecords: AssetRecord[] = [];
    const questionRecords: QuestionItem[] = [];

    for (let i = 0; i < specs.length; i += 1) {
      const spec = specs[i];
      const qId = generateExamId('q');
      const assetId = generateAssetId();
      const rendered = await renderDemoQuestionCardBlob({
        badge: spec.badge,
        title: spec.title,
        formulaMain: spec.formulaMain,
        subText: spec.subText
      });

      assetRecords.push({
        id: assetId,
        questionId: qId,
        mimeType: rendered.blob.type || 'image/jpeg',
        size: rendered.blob.size,
        width: rendered.width,
        height: rendered.height,
        blob: rendered.blob,
        createdAt: now
      });

      questionRecords.push({
        id: qId,
        examSetId: demoSet.id,
        order: i + 1,
        label: spec.label,
        assetId,
        extractedText: spec.extractedText,
        status: 'todo',
        createdAt: now,
        updatedAt: now
      });
    }

    await db.transaction(
      'rw',
      [db.examSets, db.questions, db.assets],
      async () => {
        const countInsideTx = await db.examSets.count();
        if (countInsideTx > 0) return;
        await db.examSets.put(demoSet);
        await db.assets.bulkPut(assetRecords);
        await db.questions.bulkPut(questionRecords);
      }
    );

    return true;
  })().finally(() => {
    demoSeedPromise = null;
  });

  return demoSeedPromise;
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
