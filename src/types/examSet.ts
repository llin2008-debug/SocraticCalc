import type { SubjectType } from './rag';

export type QuestionStatus = 'todo' | 'stuck' | 'done';

export interface ExamSet {
  id: string;
  title: string;
  course: SubjectType;
  /** 可选指向统一学科注册表中的自定义学科 ID */
  subjectId?: string;
  year?: string;
  tags: string[];
  isDemo?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface QuestionItem {
  id: string;
  examSetId: string;
  order: number;
  label: string;
  assetId: string;
  extractedText?: string;
  status: QuestionStatus;
  sessionId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExamSetWithStats extends ExamSet {
  totalCount: number;
  doneCount: number;
  stuckCount: number;
  todoCount: number;
}

export interface PendingExamQuestionLaunch {
  launchId: string;
  examSetId: string;
  questionId: string;
}

export function normalizeExamCourse(raw: unknown): SubjectType {
  return raw === 'linalg' ? 'linalg' : 'calculus';
}

export function normalizeQuestionStatus(raw: unknown): QuestionStatus {
  if (raw === 'done') return 'done';
  if (raw === 'stuck' || raw === 'in_progress') return 'stuck';
  return 'todo';
}
