/**
 * 考前禁读锁（exam_locks）全链路物理防漏模块（v3-personal）
 * - 零修改冻结契约 src/types/{rag,mistake,settings}.ts
 * - 覆盖全部 5 条读取通道：retriever.ts、manage_rag_docs、manage_sessions(read_messages)、manage_mistakes_and_guide（含历史学案）、get_app_context
 */

import type { ChatSession, StoredChatMessage } from '../../components/chat/chatStorage';
import type { CoachExamLockEntry, MistakeCoachMeta } from '../../types/coach';
import type { LearnerMemoryItem } from '../../types/memory';
import type { MistakeItem } from '../../types/mistake';
import type { ExamChunk, ExamDocument } from '../../types/rag';
import type { SavedStudyGuideRecord } from '../db/studyGuideRepo';
import { getLocalDateKey } from '../db/studyPlanRepo';

export const COACH_EXAM_LOCKS_FALLBACK_KEY = 'socraticcalc_coach_exam_locks_v1';
export const REDACTED_LOCK_PLACEHOLDER = '[内容已由考前禁读锁屏蔽，考后解锁前不可读取]';

/**
 * 判断某条禁读锁在 referenceDate 下是否仍然生效
 */
export function isExamLockActive(
  lock: CoachExamLockEntry,
  referenceDate: string
): boolean {
  if (!lock.locked) return false;
  if (lock.unlockAfterDate && referenceDate > lock.unlockAfterDate) {
    return false;
  }
  return true;
}

/**
 * 同步读取本地镜像中的当前生效禁读锁（供 retriever.ts 等同步纯函数兜底使用，不阻塞首屏）
 */
export function loadActiveExamLocksSync(
  referenceDate = getLocalDateKey()
): CoachExamLockEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(COACH_EXAM_LOCKS_FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return (parsed as CoachExamLockEntry[]).filter(
      (item) =>
        item &&
        typeof item === 'object' &&
        typeof item.targetId === 'string' &&
        isExamLockActive(item, referenceDate)
    );
  } catch {
    return [];
  }
}

export function getActiveExamLocks(
  locks: ReadonlyArray<CoachExamLockEntry>,
  referenceDate = getLocalDateKey()
): CoachExamLockEntry[] {
  return locks.filter((l) => isExamLockActive(l, referenceDate));
}

function normalizeNeedle(raw?: string): string {
  return (raw ?? '').trim().toLowerCase();
}

/**
 * 判定目标实体是否命中任意生效的考前禁读锁（支持 docId、examSetId、keyword 与锁标签匹配）
 */
export function findMatchingExamLock(
  target: {
    docId?: string;
    examSetId?: string;
    texts?: ReadonlyArray<string | undefined>;
  },
  activeLocks: ReadonlyArray<CoachExamLockEntry>
): CoachExamLockEntry | null {
  if (activeLocks.length === 0) return null;

  const combinedText = (target.texts ?? [])
    .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    .join('\n')
    .toLowerCase();

  for (const lock of activeLocks) {
    const idNeedle = lock.targetId.trim();
    if (!idNeedle) continue;

    if (lock.targetType === 'rag_doc') {
      if (target.docId && target.docId.trim() === idNeedle) {
        return lock;
      }
      const labelNeedle = normalizeNeedle(lock.label);
      if (labelNeedle.length >= 3 && combinedText.includes(labelNeedle)) {
        return lock;
      }
    } else if (lock.targetType === 'exam_set') {
      if (target.examSetId && target.examSetId.trim() === idNeedle) {
        return lock;
      }
      const labelNeedle = normalizeNeedle(lock.label);
      if (labelNeedle.length >= 3 && combinedText.includes(labelNeedle)) {
        return lock;
      }
    } else if (lock.targetType === 'keyword') {
      const kw = normalizeNeedle(idNeedle);
      if (kw && combinedText.includes(kw)) {
        return lock;
      }
    }
  }

  return null;
}

/**
 * 1. RAG 切片物理过滤（供 retriever.ts 与 manage_rag_docs(search) 使用）
 */
export function filterUnlockedExamChunks(
  chunks: ReadonlyArray<ExamChunk>,
  activeLocks: ReadonlyArray<CoachExamLockEntry>
): ExamChunk[] {
  if (activeLocks.length === 0) return [...chunks];
  return chunks.filter(
    (chunk) =>
      !findMatchingExamLock(
        {
          docId: chunk.docId,
          texts: [chunk.sourceFile, chunk.title, chunk.questionText]
        },
        activeLocks
      )
  );
}

/**
 * 2. RAG 文档列表过滤（供 get_app_context 与 manage_rag_docs(list/read_doc) 使用）
 */
export function filterUnlockedExamDocuments<
  T extends Pick<ExamDocument, 'id' | 'title' | 'fileName'>
>(
  docs: ReadonlyArray<T>,
  activeLocks: ReadonlyArray<CoachExamLockEntry>
): { unlocked: T[]; blocked: T[] } {
  if (activeLocks.length === 0) return { unlocked: [...docs], blocked: [] };
  const unlocked: T[] = [];
  const blocked: T[] = [];
  for (const doc of docs) {
    const matched = findMatchingExamLock(
      { docId: doc.id, texts: [doc.title, doc.fileName] },
      activeLocks
    );
    if (matched) blocked.push(doc);
    else unlocked.push(doc);
  }
  return { unlocked, blocked };
}

/**
 * 3. 会话元数据与消息正文屏蔽（供 get_app_context 与 manage_sessions(read_messages) 使用）
 */
export function isSessionLockedByExamLocks(
  session: ChatSession & { examSetId?: string },
  activeLocks: ReadonlyArray<CoachExamLockEntry>
): CoachExamLockEntry | null {
  if (activeLocks.length === 0) return null;
  const citationDocIds = session.messages.flatMap((m) =>
    (m.ragCitations ?? []).map((c) => c.docId)
  );
  const citationTitles = session.messages.flatMap((m) =>
    (m.ragCitations ?? []).map((c) => `${c.docTitle} ${c.sourceFile}`)
  );

  for (const docId of citationDocIds) {
    const m = findMatchingExamLock({ docId }, activeLocks);
    if (m) return m;
  }

  return findMatchingExamLock(
    {
      examSetId: session.examSetId,
      texts: [session.title, ...citationTitles]
    },
    activeLocks
  );
}

export function sanitizeSessionMessagesWithExamLocks(
  session: ChatSession & { examSetId?: string },
  messages: ReadonlyArray<StoredChatMessage>,
  activeLocks: ReadonlyArray<CoachExamLockEntry>
): {
  sessionBlocked: boolean;
  blockedReason?: string;
  messages: Array<{
    message: StoredChatMessage;
    redacted: boolean;
    redactedByLabel?: string;
  }>;
} {
  if (activeLocks.length === 0) {
    return {
      sessionBlocked: false,
      messages: messages.map((message) => ({ message, redacted: false }))
    };
  }

  const wholeSessionLock = isSessionLockedByExamLocks(session, activeLocks);
  if (wholeSessionLock) {
    return {
      sessionBlocked: true,
      blockedReason: `该会话关联已锁定的考前禁读卷「${wholeSessionLock.label}」，解锁前禁止读取消息内容。`,
      messages: messages.map((msg) => ({
        message: {
          ...msg,
          text: REDACTED_LOCK_PLACEHOLDER,
          reasoning: undefined,
          ragCitations: undefined
        },
        redacted: true,
        redactedByLabel: wholeSessionLock.label
      }))
    };
  }

  return {
    sessionBlocked: false,
    messages: messages.map((msg) => {
      const citationLocks = (msg.ragCitations ?? [])
        .map((c) =>
          findMatchingExamLock(
            { docId: c.docId, texts: [c.docTitle, c.sourceFile, c.chunkTitle] },
            activeLocks
          )
        )
        .filter((x): x is CoachExamLockEntry => x !== null);

      const textLock = findMatchingExamLock(
        { texts: [msg.text, msg.reasoning] },
        activeLocks
      );

      const matched = citationLocks[0] ?? textLock;
      if (!matched) {
        return { message: msg, redacted: false };
      }

      return {
        message: {
          ...msg,
          text: REDACTED_LOCK_PLACEHOLDER,
          reasoning: undefined,
          ragCitations: undefined
        },
        redacted: true,
        redactedByLabel: matched.label
      };
    })
  };
}

/**
 * 4. 错题本列表脱敏过滤（供 manage_mistakes_and_guide(list) 与 get_app_context 使用）
 */
export function filterMistakesWithExamLocks(
  mistakes: ReadonlyArray<MistakeItem>,
  activeLocks: ReadonlyArray<CoachExamLockEntry>
): { unlocked: MistakeItem[]; blockedCount: number } {
  if (activeLocks.length === 0) {
    return { unlocked: [...mistakes], blockedCount: 0 };
  }
  const unlocked: MistakeItem[] = [];
  let blockedCount = 0;
  for (const m of mistakes) {
    const matched = findMatchingExamLock(
      {
        texts: [
          m.topic,
          m.question,
          m.correctIdea,
          m.sessionTitle,
          m.relatedExamTitle,
          ...(m.tags ?? [])
        ]
      },
      activeLocks
    );
    if (matched) blockedCount += 1;
    else unlocked.push(m);
  }
  return { unlocked, blockedCount };
}

/**
 * 5. 历史学案列表与全文读取屏蔽（供 manage_mistakes_and_guide 的 list/read/archive_study_guide 使用）
 */
export function findStudyGuideExamLock(
  guide: Pick<SavedStudyGuideRecord, 'payload'>,
  activeLocks: ReadonlyArray<CoachExamLockEntry>
): CoachExamLockEntry | null {
  if (activeLocks.length === 0) return null;
  const p = guide.payload;
  const texts: string[] = [
    p.title,
    p.summary,
    ...p.knowledgePoints,
    ...p.mistakeReviews.flatMap((r) => [r.originalQuestion, r.keyMethod]),
    ...p.practiceProblems.flatMap((q) => [q.question, q.solution])
  ];
  return findMatchingExamLock({ texts }, activeLocks);
}

export function filterStudyGuidesWithExamLocks(
  guides: ReadonlyArray<SavedStudyGuideRecord>,
  activeLocks: ReadonlyArray<CoachExamLockEntry>
): { unlocked: SavedStudyGuideRecord[]; blockedCount: number } {
  if (activeLocks.length === 0) {
    return { unlocked: [...guides], blockedCount: 0 };
  }
  const unlocked: SavedStudyGuideRecord[] = [];
  let blockedCount = 0;
  for (const g of guides) {
    if (findStudyGuideExamLock(g, activeLocks)) {
      blockedCount += 1;
    } else {
      unlocked.push(g);
    }
  }
  return { unlocked, blockedCount };
}

/**
 * 6. 教练错题元数据过滤（供 coachContextBuilder 与 get_coach_status 共用）
 */
export function filterMistakeCoachMetasWithExamLocks(
  metas: ReadonlyArray<MistakeCoachMeta>,
  activeLocks: ReadonlyArray<CoachExamLockEntry>
): { unlocked: MistakeCoachMeta[]; blockedCount: number } {
  if (activeLocks.length === 0) {
    return { unlocked: [...metas], blockedCount: 0 };
  }
  const unlocked: MistakeCoachMeta[] = [];
  let blockedCount = 0;
  for (const m of metas) {
    const matched = findMatchingExamLock(
      {
        texts: [m.code, m.title, m.source, m.triggerSignal, m.fastRoute]
      },
      activeLocks
    );
    if (matched) blockedCount += 1;
    else unlocked.push(m);
  }
  return { unlocked, blockedCount };
}

/**
 * 7. 长期记忆过滤（供 memoryRepo.recallRelevantMemories 及双轨复用）
 */
export function filterMemoriesWithExamLocks<
  T extends Pick<LearnerMemoryItem, 'topic' | 'insight' | 'content' | 'tags'>
>(
  memories: ReadonlyArray<T>,
  activeLocks: ReadonlyArray<CoachExamLockEntry>
): { unlocked: T[]; blockedCount: number } {
  if (activeLocks.length === 0) {
    return { unlocked: [...memories], blockedCount: 0 };
  }
  const unlocked: T[] = [];
  let blockedCount = 0;
  for (const m of memories) {
    const matched = findMatchingExamLock(
      {
        texts: [m.topic, m.insight, m.content, ...(m.tags ?? [])]
      },
      activeLocks
    );
    if (matched) blockedCount += 1;
    else unlocked.push(m);
  }
  return { unlocked, blockedCount };
}
