/**
 * v3-personal 一次性精确 ID 遗留演示/预置数据清理器
 * - 严格按精确内置 ID 匹配，绝不误删任何用户真实学习数据：
 *   - RAG 预置样卷：preset_calculus_final_v1、preset_linalg_final_v1
 *   - 演示整卷：examset_demo_calculus_v2（连带其切题与对应图片资源）
 *   - 示例错题：mock-m-1、mock-m-2、mock-m-3
 * - 配合 E2EE 跨端同步：清理时为受影响的同步域写入墓碑（tombstone）并排入脏队列，
 *   且同步接收端（syncApplyRemote）与收集端（syncRepo）共同忽略这些精确 ID，彻底防止旧设备把预置项拉回。
 */

import {
  MISTAKES_STORAGE_KEY,
  loadMistakes
} from '../../services/mistakeStorage';
import type { SyncDirtyEntry, SyncDomain } from '../../types/sync';
import { EXAM_DOCS_STORAGE_KEY } from '../rag/examStorage';
import { db } from './database';
import { ensureDexieReady } from './migration';

export const LEGACY_DEMO_CLEANUP_FLAG_KEY =
  'socraticcalc_v3_legacy_demo_cleaned_v1';

export const LEGACY_DEMO_RAG_DOC_IDS: ReadonlySet<string> = new Set([
  'preset_calculus_final_v1',
  'preset_linalg_final_v1'
]);

export const LEGACY_DEMO_EXAM_SET_IDS: ReadonlySet<string> = new Set([
  'examset_demo_calculus_v2'
]);

export const LEGACY_DEMO_MISTAKE_IDS: ReadonlySet<string> = new Set([
  'mock-m-1',
  'mock-m-2',
  'mock-m-3'
]);

/** 判断某条跨端同步记录是否属于 v3 已废弃的精确内置预置/演示 ID */
export function isLegacyDemoRecord(
  domain: SyncDomain,
  recordId: string
): boolean {
  if (!recordId) return false;
  if (domain === 'rag_doc') {
    return LEGACY_DEMO_RAG_DOC_IDS.has(recordId);
  }
  if (domain === 'mistake' || domain === 'mistake_meta') {
    return LEGACY_DEMO_MISTAKE_IDS.has(recordId);
  }
  return false;
}

export interface LegacyDemoCleanupResult {
  ran: boolean;
  removedRagDocIds: string[];
  removedExamSetIds: string[];
  removedMistakeIds: string[];
}

function readLsFlag(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(LEGACY_DEMO_CLEANUP_FLAG_KEY) === '1';
  } catch {
    return false;
  }
}

function writeLsFlag(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LEGACY_DEMO_CLEANUP_FLAG_KEY, '1');
  } catch {
    // 忽略隐私模式或配额异常
  }
}

/**
 * 一次性执行精确 ID 清理（已执行过则直接短路）。
 * 可传入 `{ force: true }` 供单元测试重复验证。
 */
export async function runLegacyDemoDataCleanupOnce(options?: {
  force?: boolean;
}): Promise<LegacyDemoCleanupResult> {
  if (typeof window === 'undefined') {
    return {
      ran: false,
      removedRagDocIds: [],
      removedExamSetIds: [],
      removedMistakeIds: []
    };
  }

  if (!options?.force && readLsFlag()) {
    return {
      ran: false,
      removedRagDocIds: [],
      removedExamSetIds: [],
      removedMistakeIds: []
    };
  }

  const removedRagSet = new Set<string>();
  const removedExamSet = new Set<string>();
  const removedMistakeSet = new Set<string>();

  // 1. 清理 localStorage 里的精确预置 RAG 文档
  try {
    const rawDocs = window.localStorage.getItem(EXAM_DOCS_STORAGE_KEY);
    if (rawDocs) {
      const parsed = JSON.parse(rawDocs) as unknown;
      if (Array.isArray(parsed)) {
        const kept = parsed.filter((item) => {
          const id =
            item && typeof item === 'object'
              ? (item as Record<string, unknown>).id
              : undefined;
          if (typeof id === 'string' && LEGACY_DEMO_RAG_DOC_IDS.has(id)) {
            removedRagSet.add(id);
            return false;
          }
          return true;
        });
        if (removedRagSet.size > 0) {
          window.localStorage.setItem(
            EXAM_DOCS_STORAGE_KEY,
            JSON.stringify(kept)
          );
        }
      }
    }
  } catch {
    // 忽略异常
  }

  // 2. 清理 localStorage 里的精确示例错题 mock-m-1/2/3
  try {
    const rawMistakes = window.localStorage.getItem(MISTAKES_STORAGE_KEY);
    if (rawMistakes) {
      const existing = loadMistakes();
      const kept = existing.filter((m) => {
        if (LEGACY_DEMO_MISTAKE_IDS.has(m.id)) {
          removedMistakeSet.add(m.id);
          return false;
        }
        return true;
      });
      if (removedMistakeSet.size > 0) {
        window.localStorage.setItem(MISTAKES_STORAGE_KEY, JSON.stringify(kept));
      }
    }
  } catch {
    // 忽略异常
  }

  // 3. 清理 Dexie 中的精确预置文档、演示整卷（含题目与图片资产）及示例错题
  const ready = await ensureDexieReady();
  if (ready.ok && !ready.fallbackToLocalStorage) {
    try {
      const ragIdsToDelete: string[] = [];
      for (const id of LEGACY_DEMO_RAG_DOC_IDS) {
        const hit = await db.ragDocs.get(id);
        if (hit) {
          ragIdsToDelete.push(id);
          removedRagSet.add(id);
        }
      }
      if (ragIdsToDelete.length > 0) {
        await db.ragDocs.bulkDelete(ragIdsToDelete);
      }

      const mistakeIdsToDelete: string[] = [];
      for (const id of LEGACY_DEMO_MISTAKE_IDS) {
        const hit = await db.mistakes.get(id);
        if (hit) {
          mistakeIdsToDelete.push(id);
          removedMistakeSet.add(id);
        }
      }
      if (mistakeIdsToDelete.length > 0) {
        await db.mistakes.bulkDelete(mistakeIdsToDelete);
      }

      for (const setId of LEGACY_DEMO_EXAM_SET_IDS) {
        const examSet = await db.examSets.get(setId);
        const questions = await db.questions
          .where('examSetId')
          .equals(setId)
          .toArray();
        if (examSet || questions.length > 0) {
          removedExamSet.add(setId);
          const qIds = questions.map((q) => q.id);
          const assetIds = questions
            .map((q) => q.assetId)
            .filter((aid): aid is string => Boolean(aid && aid.trim()));
          await db.transaction(
            'rw',
            [db.examSets, db.questions, db.assets],
            async () => {
              await db.examSets.delete(setId);
              if (qIds.length > 0) {
                await db.questions.bulkDelete(qIds);
              }
              if (assetIds.length > 0) {
                await db.assets.bulkDelete(assetIds);
              }
            }
          );
        }
      }
    } catch {
      // Dexie 不可用时不影响主流程
    }
  }

  // 4. 若实际清理了可同步域的精确 ID，按需动态加载 syncStorage 写入 tombstone + 脏队列
  const removedRagDocIds = Array.from(removedRagSet);
  const removedExamSetIds = Array.from(removedExamSet);
  const removedMistakeIds = Array.from(removedMistakeSet);

  if (removedRagDocIds.length > 0 || removedMistakeIds.length > 0) {
    try {
      const nowIso = new Date().toISOString();
      const {
        enqueueSyncDirty,
        loadSyncTombstones,
        saveSyncTombstones,
        syncCompositeKey
      } = await import('../sync/syncStorage');

      const tombstones = await loadSyncTombstones();
      const dirtyEntries: SyncDirtyEntry[] = [];

      for (const docId of removedRagDocIds) {
        tombstones[syncCompositeKey('rag_doc', docId)] = nowIso;
        dirtyEntries.push({
          domain: 'rag_doc',
          recordId: docId,
          deleted: true,
          updatedAt: nowIso
        });
      }

      for (const mistakeId of removedMistakeIds) {
        tombstones[syncCompositeKey('mistake', mistakeId)] = nowIso;
        dirtyEntries.push({
          domain: 'mistake',
          recordId: mistakeId,
          deleted: true,
          updatedAt: nowIso
        });
      }

      await saveSyncTombstones(tombstones);
      await enqueueSyncDirty(dirtyEntries);
    } catch {
      // 同步模块未启用或不可用时静默跳过
    }
  }

  writeLsFlag();
  return {
    ran: true,
    removedRagDocIds,
    removedExamSetIds,
    removedMistakeIds
  };
}
