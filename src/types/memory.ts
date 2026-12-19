/**
 * Phase 4 结构化长期学情记忆类型
 */

export type MemoryKind = 'preference' | 'weakness' | 'milestone';

export interface LearnerMemoryItem {
  id: string;
  kind: MemoryKind;
  topic: string;
  insight: string;
  /** 兼容旧版单字段读写：始终保持 `${topic}：${insight}` */
  content: string;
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
  tags?: string[];
  enabled?: boolean;
  sourceSessionId?: string;
}

export interface UpdateMemoryInput {
  kind?: MemoryKind;
  topic?: string;
  insight?: string;
  tags?: string[];
  enabled?: boolean;
}

export interface RecalledMemoryItem {
  memory: LearnerMemoryItem;
  score: number;
  reason: 'preference_floor' | 'relevance';
}
