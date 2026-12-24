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

/**
 * 按 ID 批量删除本地历史学案记录（同步更新 localStorage 镜像与 Dexie pluginData）。
 */
export async function deleteSavedStudyGuides(ids: string[]): Promise<number> {
  const uniqueIds = Array.from(
    new Set(
      ids
        .filter((id): id is string => typeof id === 'string')
        .map((id) => id.trim())
        .filter(Boolean)
    )
  );
  if (uniqueIds.length === 0) return 0;

  const existing = await listSavedStudyGuides();
  const idSet = new Set(uniqueIds);
  const nextItems = existing.filter((item) => !idSet.has(item.id));
  const deletedCount = existing.length - nextItems.length;
  if (deletedCount === 0) return 0;

  const nowIso = new Date().toISOString();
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
      // 已有 localStorage 镜像兜底
    }
  }
  return deletedCount;
}

/**
 * 将结构化复习学案转为标准 Markdown：
 * - includeSolutions=false（默认，用于按需归档进 RAG 知识库）：保留知识点、公式表、错因诊断及巩固题题干+起手提示，
 *   严禁写入完整解答 solution，守住 AC-2 防剧透红线；
 * - includeSolutions=true（用于导出独立 .md 学案文件）：包含可折叠的完整解析与答案。
 */
export function formatStudyGuideToMarkdown(
  payload: StudyGuidePayload,
  options?: { includeSolutions?: boolean }
): string {
  const includeSolutions = Boolean(options?.includeSolutions);
  const lines: string[] = [];

  lines.push(`# ${payload.title}`);
  lines.push('');
  if (payload.knowledgePoints.length > 0) {
    lines.push(`- 考点标签：${payload.knowledgePoints.join('、')}`);
    lines.push('');
  }
  if (payload.summary.trim()) {
    lines.push(`> ${payload.summary.trim()}`);
    lines.push('');
  }

  if (payload.formulaCheatSheet.length > 0) {
    lines.push('## 核心公式速查与使用时机');
    lines.push('');
    for (const f of payload.formulaCheatSheet) {
      lines.push(`- **${f.name}**：${f.expression}`);
      if (f.usageTip.trim()) {
        lines.push(`  - 提示：${f.usageTip.trim()}`);
      }
    }
    lines.push('');
  }

  if (payload.mistakeReviews.length > 0) {
    lines.push('## 高频错题诊断与关键方法');
    lines.push('');
    payload.mistakeReviews.forEach((rev, idx) => {
      lines.push(`### 错题复盘 ${idx + 1}`);
      lines.push(`- 原题：${rev.originalQuestion}`);
      lines.push(`- 误区诊断：${rev.errorDiagnosis}`);
      lines.push(`- 核心思路提示：${rev.keyMethod}`);
      if (rev.checkpointTip.trim()) {
        lines.push(`- 收尾核验：${rev.checkpointTip.trim()}`);
      }
      lines.push('');
    });
  }

  if (payload.practiceProblems.length > 0) {
    payload.practiceProblems.forEach((prob, idx) => {
      lines.push(`## 巩固练习 ${idx + 1}（${prob.difficulty}）`);
      lines.push('');
      lines.push(prob.question);
      lines.push('');
      lines.push('### 核心思路提示');
      lines.push(prob.hint);
      lines.push('');
      if (includeSolutions && prob.solution.trim()) {
        lines.push('<details>');
        lines.push('<summary>展开完整解答</summary>');
        lines.push('');
        lines.push(prob.solution);
        lines.push('');
        lines.push('</details>');
        lines.push('');
      }
    });
  }

  return lines.join('\n').trim() + '\n';
}
