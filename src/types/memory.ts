/**
 * Phase 4 结构化长期学情记忆类型
 */

import type { SubjectType } from './rag';

export type MemoryKind = 'preference' | 'weakness' | 'milestone';

export interface LearnerMemoryItem {
  id: string;
  kind: MemoryKind;
  topic: string;
  insight: string;
  /** 兼容旧版单字段读写：始终保持 `${topic}：${insight}` */
  content: string;
  /** 可选兼容学科基底字段 */
  subject?: SubjectType;
  /** 可选指向统一学科注册表中的自定义学科 ID */
  subjectId?: string;
  tags: string[];
  enabled: boolean;
  sourceSessionId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateMemoryInput {
  kind: MemoryKind;
  topic: string;
  insight: string;
  subject?: SubjectType;
  subjectId?: string;
  tags?: string[];
  enabled?: boolean;
  sourceSessionId?: string;
}

export interface UpdateMemoryInput {
  kind?: MemoryKind;
  topic?: string;
  insight?: string;
  subject?: SubjectType;
  subjectId?: string;
  tags?: string[];
  enabled?: boolean;
}

export interface RecalledMemoryItem {
  memory: LearnerMemoryItem;
  score: number;
  reason: 'preference_floor' | 'relevance';
}
