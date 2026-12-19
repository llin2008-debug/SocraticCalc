import type { SubjectType } from './rag';

export type FlashcardRating = 'again' | 'hard' | 'good';

export interface FlashcardItem {
  id: string;
  deck: string;
  subject: SubjectType;
  /** 可选指向统一学科注册表中的自定义学科 ID */
  subjectId?: string;
  front: string;
  back: string;
  tags: string[];
  sourceSessionId?: string;
  sourceSessionTitle?: string;
  sourceMessageId?: string;
  intervalDays: number;
  repetitions: number;
  easeFactor: number;
  dueAt: string;
  lastReviewedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface FlashcardCreateInput {
  deck?: string;
  subject: SubjectType;
  subjectId?: string;
  front: string;
  back: string;
  tags?: string[];
  sourceSessionId?: string;
  sourceSessionTitle?: string;
  sourceMessageId?: string;
}

export type FlashcardAiRefineResult =
  | {
      ok: true;
      front: string;
      back: string;
      tags: string[];
      isDemo?: boolean;
    }
  | {
      ok: false;
      error: string;
    };
