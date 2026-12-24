/**
 * 已生成复习学案（StudyGuidePayload）的本地历史持久化仓储
 * - 统一存入 Dexie `pluginData`（pluginId: 'builtin-study-guides', key: 'history_v1'）+ localStorage 同步镜像
 * - 零改动冻结契约 `src/types/mistake.ts` 与 Dexie `SCHEMA_VERSION = 1`
 * - 供 Personal Agent 读取最近或指定学案内容（知识点、公式表、错题复盘、巩固练习题与解析）
 */

import type { StudyGuidePayload } from '../../types/mistake';
import { db } from './database';
import { ensureDexieReady } from './migration';

export const STUDY_GUIDE_PLUGIN_ID = 'builtin-study-guides';
export const STUDY_GUIDE_HISTORY_KEY = 'history_v1';
export const STUDY_GUIDE_FALLBACK_STORAGE_KEY =
  'socraticcalc_study_guides_history_v1';

const MAX_SAVED_STUDY_GUIDES = 10;

export interface SavedStudyGuideRecord {
  id: string;
  generatedAt: string;
  payload: StudyGuidePayload;
}

interface StudyGuideHistoryEnvelope {
  items: SavedStudyGuideRecord[];
  updatedAt: string;
}

function readLocalEnvelope(): StudyGuideHistoryEnvelope | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STUDY_GUIDE_FALLBACK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    const obj = parsed as Record<string, unknown>;
    if (!Array.isArray(obj.items)) return null;
    return {
      items: sanitizeRecords(obj.items),
      updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : ''
    };
  } catch {
    return null;
  }
}

function writeLocalEnvelope(envelope: StudyGuideHistoryEnvelope): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      STUDY_GUIDE_FALLBACK_STORAGE_KEY,
      JSON.stringify(envelope)
    );
  } catch {
    // 忽略局部存储配额或隐私模式异常
  }
}

function parseIsoMs(iso?: string): number {
  if (!iso || typeof iso !== 'string') return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function isValidPayload(raw: unknown): raw is StudyGuidePayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.title === 'string' &&
    obj.title.trim().length > 0 &&
    Array.isArray(obj.practiceProblems)
  );
}

function sanitizeRecords(rawList: unknown): SavedStudyGuideRecord[] {
  if (!Array.isArray(rawList)) return [];
  const out: SavedStudyGuideRecord[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.id !== 'string' || !obj.id.trim()) continue;
    if (!isValidPayload(obj.payload)) continue;
    out.push({
      id: obj.id.trim(),
      generatedAt:
        typeof obj.generatedAt === 'string' && obj.generatedAt.trim()
          ? obj.generatedAt.trim()
          : obj.payload.generatedAt || new Date().toISOString(),
      payload: obj.payload
    });
    if (out.length >= MAX_SAVED_STUDY_GUIDES) break;
  }
  return out;
}

export async function listSavedStudyGuides(): Promise<SavedStudyGuideRecord[]> {
  const localEnv = readLocalEnvelope();
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    return localEnv?.items ?? [];
  }

  try {
    const rec = await db.pluginData.get([
      STUDY_GUIDE_PLUGIN_ID,
      STUDY_GUIDE_HISTORY_KEY
    ]);
    if (!rec || !Array.isArray(rec.value)) {
      return localEnv?.items ?? [];
    }
    const dbItems = sanitizeRecords(rec.value);
    if (localEnv && parseIsoMs(localEnv.updatedAt) > parseIsoMs(rec.updatedAt)) {
      return localEnv.items;
    }
    return dbItems;
  } catch {
    return localEnv?.items ?? [];
  }
}

export async function saveGeneratedStudyGuide(
  payload: StudyGuidePayload
): Promise<SavedStudyGuideRecord> {
  const nowIso = payload.generatedAt || new Date().toISOString();
  const record: SavedStudyGuideRecord = {
    id: `sg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    generatedAt: nowIso,
    payload
  };

  const existing = await listSavedStudyGuides();
  // 短时间内重复生成同标题同档位学案时替换最新一条，避免刷屏冗余
  const nowMs = parseIsoMs(nowIso) || Date.now();
  const filtered = existing.filter((item, idx) => {
    if (idx !== 0) return true;
    const sameMeta =
      item.payload.title === payload.title &&
      item.payload.size === payload.size &&
      item.payload.practiceProblems.length === payload.practiceProblems.length;
    const withinWindow = Math.abs(nowMs - parseIsoMs(item.generatedAt)) < 10_000;
    return !(sameMeta && withinWindow);
  });

  const nextItems = [record, ...filtered].slice(0, MAX_SAVED_STUDY_GUIDES);
  writeLocalEnvelope({ items: nextItems, updatedAt: nowIso });

  const ready = await ensureDexieReady();
  if (ready.ok && !ready.fallbackToLocalStorage) {
    try {
      await db.pluginData.put({
        pluginId: STUDY_GUIDE_PLUGIN_ID,
        key: STUDY_GUIDE_HISTORY_KEY,
        value: nextItems,
        updatedAt: nowIso
      });
    } catch {
      // 已有 localStorage 同步镜像保底
    }
  }

  return record;
}

export async function getSavedStudyGuide(
  id?: string
): Promise<SavedStudyGuideRecord | null> {
  const list = await listSavedStudyGuides();
  if (list.length === 0) return null;
  const trimmed = id?.trim();
  if (!trimmed) return list[0];
  return list.find((item) => item.id === trimmed) ?? null;
}
