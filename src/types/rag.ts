/**
 * 共享冻结契约 — RAG 与期末真题库类型
 * 注意：修改前需双人协商确认（见 AGENTS.md 第 2 节）
 */

/** 支持的大学一年级数理学科 */
export type SubjectType = 'calculus' | 'linalg';

/** 导入的 Markdown 真题试卷元信息 */
export interface ExamDocument {
  id: string;
  fileName: string;
  title: string;
  subject: SubjectType;
  enabled: boolean;
  rawContent: string;
  chunkCount: number;
  isPreset?: boolean;
  uploadedAt: string;
}

/** 按题目切分并保护公式完整性的真题切片 */
export interface ExamChunk {
  id: string;
  docId: string;
  sourceFile: string;
  subject: SubjectType;
  title: string;
  questionText: string;
  hintSummary: string;
  fullContent: string;
  tags: string[];
  mathOperators: string[];
  tokens?: string[];
  year?: string;
}

/** 三层伪向量混合打分明细 */
export interface RetrievalScoreBreakdown {
  lexicalScore: number;
  mathScore: number;
  tagScore: number;
}

/** 单条真题召回结果及可解释溯源信息 */
export interface RetrievalResult {
  chunk: ExamChunk;
  score: number;
  breakdown: RetrievalScoreBreakdown;
  matchedTerms: string[];
  matchedOperators: string[];
  matchedTags: string[];
}

/** 伪向量检索调用参数 */
export interface SearchOptions {
  subject?: SubjectType;
  topK?: number;
  minScore?: number;
  enabledDocIds?: string[];
  weights?: {
    lexical: number;
    math: number;
    tag: number;
  };
}
