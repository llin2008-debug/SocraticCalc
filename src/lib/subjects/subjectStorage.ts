import type { SubjectType } from '../../types/rag';
import type { SubjectDefinition } from '../../types/subject';
import {
  inferSubjectFromContent,
  scoreBuiltinSubjects,
  tokenizeForRag
} from '../rag/chunker';

export const SUBJECTS_STORAGE_KEY = 'socraticcalc_subjects_v1';
export const SUBJECTS_CHANGE_EVENT = 'socraticcalc:subjects-change';
export const UNCLASSIFIED_SUBJECT_ID = 'unclassified';

const BUILTIN_TIMESTAMP = '2026-12-19T00:00:00.000Z';

/**
 * 未分类会话展示元数据（不修改冻结契约 SubjectType，仅通过可选 subjectId 表达）
 */
export const UNCLASSIFIED_SUBJECT_META: SubjectDefinition = {
  id: UNCLASSIFIED_SUBJECT_ID,
  name: '未分类',
  shortName: '未分类',
  keywords: [],
  baseSubject: 'calculus',
  builtin: true,
  createdAt: BUILTIN_TIMESTAMP
};

/**
 * 默认内置学科（严格对齐冻结契约 'calculus' 与 'linalg'，严禁使用 'linear-algebra'）
 */
export const BUILTIN_SUBJECTS: ReadonlyArray<SubjectDefinition> = [
  {
    id: 'calculus',
    name: '高等数学',
    shortName: '高数',
    keywords: [
      '高等数学',
      '高数',
      '微积分',
      '极限',
      '导数',
      '微分',
      '积分',
      '泰勒',
      '洛必达',
      '级数',
      'calculus'
    ],
    baseSubject: 'calculus',
    builtin: true,
    createdAt: BUILTIN_TIMESTAMP
  },
  {
    id: 'linalg',
    name: '线性代数',
    shortName: '线代',
    keywords: [
      '线性代数',
      '线代',
      '矩阵',
      '行列式',
      '特征值',
      '特征向量',
      '正交',
      '二次型',
      '配方法',
      '线性方程组',
      '向量组',
      'linalg'
    ],
    baseSubject: 'linalg',
    builtin: true,
    createdAt: BUILTIN_TIMESTAMP
  }
];

function sanitizeSubjectId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (cleaned.length >= 2) {
    return cleaned.slice(0, 40);
  }
  return `subj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function normalizeKeywords(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const list: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (trimmed && !list.includes(trimmed)) {
      list.push(trimmed);
    }
    if (list.length >= 24) break;
  }
  return list;
}

function normalizeSingleSubject(raw: unknown): SubjectDefinition | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim() : '';
  if (
    !id ||
    id === 'calculus' ||
    id === 'linalg' ||
    id === UNCLASSIFIED_SUBJECT_ID
  ) {
    return null;
  }

  const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 24) : '';
  if (!name) return null;

  const shortNameRaw =
    typeof obj.shortName === 'string' && obj.shortName.trim()
      ? obj.shortName.trim()
      : Array.from(name).slice(0, 4).join('');
  const shortName = Array.from(shortNameRaw).slice(0, 6).join('');
  const baseSubject: SubjectType =
    obj.baseSubject === 'linalg' ? 'linalg' : 'calculus';

  return {
    id,
    name,
    shortName: shortName || name,
    keywords: normalizeKeywords(obj.keywords),
    baseSubject,
    builtin: false,
    createdAt:
      typeof obj.createdAt === 'string' && obj.createdAt.trim()
        ? obj.createdAt.trim()
        : new Date().toISOString()
  };
}

/**
 * 归一化并确保内置两科（calculus / linalg）始终存在且排在最前
 */
export function normalizeSubjects(raw: unknown): SubjectDefinition[] {
  const result: SubjectDefinition[] = BUILTIN_SUBJECTS.map((item) => ({
    ...item,
    keywords: [...item.keywords]
  }));
  if (!Array.isArray(raw)) return result;

  const seen = new Set<string>(result.map((s) => s.id));
  for (const entry of raw) {
    const normalized = normalizeSingleSubject(entry);
    if (!normalized || seen.has(normalized.id)) continue;
    seen.add(normalized.id);
    result.push(normalized);
  }
  return result;
}

export function emitSubjectsChange(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(SUBJECTS_CHANGE_EVENT));
}

export function loadSubjects(): SubjectDefinition[] {
  if (typeof window === 'undefined') {
    return normalizeSubjects([]);
  }
  try {
    const raw = window.localStorage.getItem(SUBJECTS_STORAGE_KEY);
    if (!raw) return normalizeSubjects([]);
    const parsed = JSON.parse(raw) as unknown;
    return normalizeSubjects(parsed);
  } catch {
    return normalizeSubjects([]);
  }
}

export function saveSubjects(subjects: SubjectDefinition[]): SubjectDefinition[] {
  const normalized = normalizeSubjects(subjects);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        SUBJECTS_STORAGE_KEY,
        JSON.stringify(normalized)
      );
      emitSubjectsChange();
    } catch {
      // 忽略局部存储写入异常
    }
  }
  return normalized;
}

export function addCustomSubject(input: {
  id?: string;
  name: string;
  shortName?: string;
  keywords?: string[];
  baseSubject: SubjectType;
}): {
  ok: true;
  subject: SubjectDefinition;
  subjects: SubjectDefinition[];
} | {
  ok: false;
  error: string;
} {
  const name = input.name.trim().slice(0, 24);
  if (!name) {
    return { ok: false, error: '请输入学习方向/学科名称。' };
  }

  const current = loadSubjects();
  if (current.some((s) => s.name === name)) {
    return { ok: false, error: `学科「${name}」已存在，无需重复添加。` };
  }

  let candidateId = input.id ? sanitizeSubjectId(input.id) : sanitizeSubjectId(name);
  if (
    candidateId === 'calculus' ||
    candidateId === 'linalg' ||
    candidateId === UNCLASSIFIED_SUBJECT_ID ||
    current.some((s) => s.id === candidateId)
  ) {
    candidateId = `subj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  }

  const shortName = Array.from(
    input.shortName?.trim() || Array.from(name).slice(0, 4).join('')
  )
    .slice(0, 6)
    .join('');

  const keywords = normalizeKeywords(
    input.keywords && input.keywords.length > 0 ? input.keywords : [name]
  );
  if (!keywords.includes(name)) {
    keywords.unshift(name);
  }

  const created: SubjectDefinition = {
    id: candidateId,
    name,
    shortName: shortName || name,
    keywords,
    baseSubject: input.baseSubject === 'linalg' ? 'linalg' : 'calculus',
    builtin: false,
    createdAt: new Date().toISOString()
  };

  const next = saveSubjects([...current, created]);
  return { ok: true, subject: created, subjects: next };
}

export function deleteCustomSubject(id: string): SubjectDefinition[] {
  if (!id || id === 'calculus' || id === 'linalg') {
    return loadSubjects();
  }
  const current = loadSubjects();
  const next = current.filter((s) => s.id !== id || s.builtin);
  return saveSubjects(next);
}

/**
 * 解析记录实际展示的学科元数据（优先使用自定义 subjectId，缺失或已删除时平滑回退到 baseSubject）
 */
export function resolveSubjectMeta(
  subjects: ReadonlyArray<SubjectDefinition>,
  subjectId: string | undefined,
  fallbackSubject: SubjectType
): SubjectDefinition {
  if (subjectId === UNCLASSIFIED_SUBJECT_ID) {
    return UNCLASSIFIED_SUBJECT_META;
  }
  if (subjectId) {
    const matched = subjects.find((s) => s.id === subjectId);
    if (matched) return matched;
  }
  return (
    subjects.find((s) => s.id === fallbackSubject) ??
    (fallbackSubject === 'linalg' ? BUILTIN_SUBJECTS[1] : BUILTIN_SUBJECTS[0])
  );
}

/**
 * 强匹配学科推断：用于新建「未分类」会话首条消息自动归类；无强匹配或平局时返回 null 维持未分类
 */
export function classifySubjectStrongMatch(
  text: string,
  subjects: ReadonlyArray<SubjectDefinition>,
  fileName = ''
): { subject: SubjectType; subjectId: string } | null {
  const combined = `${fileName}\n${text}`.trim();
  if (!combined) return null;

  const lowerCombined = combined.toLowerCase();
  const tokens = new Set(tokenizeForRag(combined));
  const customSubjects = subjects.filter(
    (s) => !s.builtin && s.id !== UNCLASSIFIED_SUBJECT_ID
  );

  let bestCustom: SubjectDefinition | null = null;
  let bestScore = 0;

  for (const subj of customSubjects) {
    let score = 0;
    const names = [subj.name, subj.shortName].filter(Boolean);
    for (const label of names) {
      const lowerLabel = label.toLowerCase();
      if (lowerCombined.includes(lowerLabel)) {
        score += 5;
      }
    }
    for (const kw of subj.keywords) {
      const lowerKw = kw.toLowerCase().trim();
      if (!lowerKw) continue;
      if (tokens.has(lowerKw)) {
        score += 3;
      } else if (lowerKw.length >= 2 && lowerCombined.includes(lowerKw)) {
        score += 2;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestCustom = subj;
    }
  }

  if (bestCustom && bestScore >= 2) {
    return {
      subject: bestCustom.baseSubject,
      subjectId: bestCustom.id
    };
  }

  const { calcScore, linalgScore } = scoreBuiltinSubjects(combined, fileName);
  if (linalgScore > calcScore && linalgScore >= 2) {
    return { subject: 'linalg', subjectId: 'linalg' };
  }
  if (calcScore > linalgScore && calcScore >= 2) {
    return { subject: 'calculus', subjectId: 'calculus' };
  }
  return null;
}

/**
 * 复用 chunker.ts 词法与关键词规则自动归类：
 * - 先匹配自定义学科关键词（命中即归入对应自定义学科并带上其 baseSubject）
 * - 未命中任何自定义学科时回退 inferSubjectFromContent()
 */
export function classifySubjectFromText(
  text: string,
  subjects: ReadonlyArray<SubjectDefinition>,
  fileName = ''
): { subject: SubjectType; subjectId: string } {
  const combined = `${fileName}\n${text}`.trim();
  if (!combined) {
    return { subject: 'calculus', subjectId: 'calculus' };
  }

  const lowerCombined = combined.toLowerCase();
  const tokens = new Set(tokenizeForRag(combined));
  const customSubjects = subjects.filter((s) => !s.builtin);

  let bestCustom: SubjectDefinition | null = null;
  let bestScore = 0;

  for (const subj of customSubjects) {
    let score = 0;
    const names = [subj.name, subj.shortName].filter(Boolean);
    for (const label of names) {
      const lowerLabel = label.toLowerCase();
      if (lowerCombined.includes(lowerLabel)) {
        score += 5;
      }
    }
    for (const kw of subj.keywords) {
      const lowerKw = kw.toLowerCase().trim();
      if (!lowerKw) continue;
      if (tokens.has(lowerKw)) {
        score += 3;
      } else if (lowerKw.length >= 2 && lowerCombined.includes(lowerKw)) {
        score += 2;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestCustom = subj;
    }
  }

  if (bestCustom && bestScore >= 2) {
    return {
      subject: bestCustom.baseSubject,
      subjectId: bestCustom.id
    };
  }

  const inferred = inferSubjectFromContent(combined, fileName);
  return {
    subject: inferred,
    subjectId: inferred
  };
}
