import type { SubjectType } from './rag';

/**
 * 统一学科定义（Phase 5.5）
 * 内置学科 ID 严格对齐冻结契约 src/types/rag.ts：'calculus' 与 'linalg'
 */
export interface SubjectDefinition {
  id: string;
  name: string;
  shortName: string;
  keywords: string[];
  /** 兼容冻结契约与 RAG 权重兜底 */
  baseSubject: SubjectType;
  builtin?: boolean;
  createdAt: string;
}

export type SessionGroupBy = 'subject' | 'time' | 'none';
export type SessionSortBy = 'updatedAt' | 'createdAt';
