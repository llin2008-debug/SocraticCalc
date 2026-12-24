import {
  CHAT_SESSIONS_STORAGE_KEY,
  normalizeSession
} from '../../components/chat/chatStorage';
import {
  EXAM_DOCS_STORAGE_KEY,
  normalizeExamDocument
} from '../rag/examStorage';
import type { MistakeItem } from '../../types/mistake';
import {
  dataUrlToBlob,
  generateAssetId
} from './assets';
import {
  db,
  type AssetRecord,
  type RagDocRecord,
  type SessionRecord
} from './database';

export const DEXIE_MIGRATION_FLAG_KEY = 'socraticcalc_dexie_migrated_v1';
const MISTAKES_LEGACY_KEY = 'socraticcalc_mistakes_v1';

export interface DexieReadyResult {
  ok: boolean;
  migrated: boolean;
  fallbackToLocalStorage: boolean;
}

let readyPromise: Promise<DexieReadyResult> | null = null;
let persistRequested = false;

function requestPersistentStorageSilently(): void {
  if (persistRequested || typeof navigator === 'undefined') return;
  persistRequested = true;
  try {
    const persistFn = navigator.storage?.persist;
    if (typeof persistFn === 'function') {
      void persistFn.call(navigator.storage).catch(() => false);
    }
  } catch {
    // 兼容不支持 navigator.storage.persist 的环境，静默忽略
  }
}

function readLocalStorageJsonArray(key: string): unknown[] | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function normalizeLegacyMistakeForMigration(raw: unknown): MistakeItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.subject !== 'calculus' && obj.subject !== 'linalg') return null;
  if (obj.source !== 'variant-wrong' && obj.source !== 'manual') return null;
  const question = typeof obj.question === 'string' ? obj.question.trim() : '';
  const correctIdea =
    typeof obj.correctIdea === 'string' ? obj.correctIdea.trim() : '';
  if (!question || !correctIdea) return null;

  const id =
    typeof obj.id === 'string' && obj.id.trim()
      ? obj.id.trim()
      : `mistake_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

  return {
    id,
    subject: obj.subject,
    topic:
      typeof obj.topic === 'string' && obj.topic.trim()
        ? obj.topic.trim()
        : obj.subject === 'calculus'
          ? '高等数学综合'
          : '线性代数综合',
    tags: Array.isArray(obj.tags)
      ? obj.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
      : [obj.subject === 'calculus' ? '高等数学' : '线性代数'],
    question,
    wrongAttempt:
      typeof obj.wrongAttempt === 'string' && obj.wrongAttempt.trim()
        ? obj.wrongAttempt.trim()
        : undefined,
    correctIdea,
    source: obj.source,
    sessionTitle:
      typeof obj.sessionTitle === 'string' && obj.sessionTitle.trim()
        ? obj.sessionTitle.trim()
        : undefined,
    relatedExamTitle:
      typeof obj.relatedExamTitle === 'string' && obj.relatedExamTitle.trim()
        ? obj.relatedExamTitle.trim()
        : undefined,
    createdAt:
      typeof obj.createdAt === 'string' && obj.createdAt.trim()
        ? obj.createdAt.trim()
        : new Date().toISOString(),
    mastered: Boolean(obj.mastered)
  };
}

/**
 * 重置迁移单次锁（仅在全量恢复或测试时内部调用）
 */
export function resetDexieReadyForReload(): void {
  readyPromise = null;
}

/**
 * 一次性无损迁移 + 异步水合门控入口：
 * - 静默尝试申请持久化存储
 * - 从 localStorage 读取旧会话（含 Base64 图片转 Blob 存入 assets）、真题库、错题本写入 Dexie
 * - 迁移完成后保留旧 localStorage key 一个版本，仅写入迁移标记 socraticcalc_dexie_migrated_v1
 */
export function ensureDexieReady(): Promise<DexieReadyResult> {
  if (typeof window === 'undefined') {
    return Promise.resolve({
      ok: false,
      migrated: false,
      fallbackToLocalStorage: true
    });
  }

  if (readyPromise) {
    return readyPromise;
  }

  readyPromise = (async (): Promise<DexieReadyResult> => {
    requestPersistentStorageSilently();

    try {
      await db.open();
    } catch {
      return {
        ok: false,
        migrated: false,
        fallbackToLocalStorage: true
      };
    }

    let alreadyMigrated = false;
    try {
      alreadyMigrated =
        window.localStorage.getItem(DEXIE_MIGRATION_FLAG_KEY) === '1';
    } catch {
      alreadyMigrated = false;
    }

    if (alreadyMigrated) {
      return {
        ok: true,
        migrated: false,
        fallbackToLocalStorage: false
      };
    }

    try {
      const legacySessionsRaw = readLocalStorageJsonArray(CHAT_SESSIONS_STORAGE_KEY);
      const legacyDocsRaw = readLocalStorageJsonArray(EXAM_DOCS_STORAGE_KEY);
      const legacyMistakesRaw = readLocalStorageJsonArray(MISTAKES_LEGACY_KEY);

      const sessionRecords: SessionRecord[] = [];
      const assetRecords: AssetRecord[] = [];

      if (legacySessionsRaw) {
        for (const rawSess of legacySessionsRaw) {
          const normalized = normalizeSession(rawSess);
          if (!normalized) continue;

          const migratedMessages = normalized.messages.map((msg) => {
            if (
              msg.role === 'user' &&
              msg.imageDataUrl &&
              msg.imageDataUrl.startsWith('data:image/')
            ) {
              try {
                const { blob, mimeType } = dataUrlToBlob(msg.imageDataUrl);
                const assetId = msg.assetId || generateAssetId();
                assetRecords.push({
                  id: assetId,
                  sessionId: normalized.id,
                  mimeType,
                  size: blob.size,
                  blob,
                  createdAt: msg.createdAt
                });
                const { imageDataUrl: _stripped, ...rest } = msg;
                return {
                  ...rest,
                  assetId
                };
              } catch {
                // 若个别旧 Base64 解码异常，原样保留确保文字与旧图不丢失
                return msg;
              }
            }
            return msg;
          });

          sessionRecords.push({
            ...normalized,
            messages: migratedMessages
          });
        }
      }

      const ragDocRecords: RagDocRecord[] = [];
      if (legacyDocsRaw) {
        for (const rawDoc of legacyDocsRaw) {
          const doc = normalizeExamDocument(rawDoc);
          if (!doc) continue;
          ragDocRecords.push({
            ...doc,
            updatedAt: doc.uploadedAt || new Date().toISOString()
          });
        }
      }

      const mistakeRecords: MistakeItem[] = [];
      if (legacyMistakesRaw) {
        for (const rawMistake of legacyMistakesRaw) {
          const item = normalizeLegacyMistakeForMigration(rawMistake);
          if (item) mistakeRecords.push(item);
        }
      }

      await db.transaction(
        'rw',
        [db.sessions, db.assets, db.ragDocs, db.mistakes],
        async () => {
          if (assetRecords.length > 0) {
            await db.assets.bulkPut(assetRecords);
          }
          if (sessionRecords.length > 0) {
            await db.sessions.bulkPut(sessionRecords);
          }
          if (ragDocRecords.length > 0) {
            await db.ragDocs.bulkPut(ragDocRecords);
          }
          if (mistakeRecords.length > 0) {
            await db.mistakes.bulkPut(mistakeRecords);
          }
        }
      );

      // 迁移完成后保留旧 localStorage key 一个版本，仅写入迁移标记便于回滚
      try {
        window.localStorage.setItem(DEXIE_MIGRATION_FLAG_KEY, '1');
      } catch {
        // 忽略标记写入异常
      }

      return {
        ok: true,
        migrated: true,
        fallbackToLocalStorage: false
      };
    } catch {
      return {
        ok: false,
        migrated: false,
        fallbackToLocalStorage: true
      };
    }
  })();

  return readyPromise;
}
