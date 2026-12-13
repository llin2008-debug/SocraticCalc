/**
 * 共享冻结契约 — 错题本与 HTML 复习学案类型
 * 注意：修改前需双人协商确认（见 AGENTS.md 第 2 节）
 */
import type { SubjectType } from './rag';

/** 错题来源：变式判题答错自动收录 或 对话中手动收藏 */
export type MistakeSource = 'variant-wrong' | 'manual';

/** 本地错题本单条记录 */
export interface MistakeItem {
  id: string;
  subject: SubjectType;
  topic: string;
  tags: string[];
  question: string;
  wrongAttempt?: string;
  correctIdea: string;
  source: MistakeSource;
  sessionTitle?: string;
  relatedExamTitle?: string;
  createdAt: string;
  mastered?: boolean;
}

/** 学案三档题量：精简速览(1~2题) / 标准复盘(3题) / 强化刷题(5题) */
export type StudyGuideSize = 'compact' | 'standard' | 'intensive';

/** 学案高频公式速查条目 */
export interface StudyGuideFormulaItem {
  name: string;
  expression: string;
  usageTip: string;
}

/** 学案中的单道错题诊断复盘 */
export interface StudyGuideMistakeReview {
  originalQuestion: string;
  errorDiagnosis: string;
  keyMethod: string;
  checkpointTip: string;
}

/** 学案中的配套巩固练习题 */
export interface StudyGuidePracticeItem {
  id: string;
  difficulty: '基础' | '中等' | '拔高';
  question: string;
  hint: string;
  solution: string;
}

/** 模型生成并填入内置 HTML 模板的学案结构化载荷 */
export interface StudyGuidePayload {
  title: string;
  subject: SubjectType | 'mixed';
  size: StudyGuideSize;
  generatedAt: string;
  summary: string;
  knowledgePoints: string[];
  formulaCheatSheet: Array<{
    name: string;
    expression: string;
    usageTip: string;
  }>;
  mistakeReviews: StudyGuideMistakeReview[];
  practiceProblems: StudyGuidePracticeItem[];
}
