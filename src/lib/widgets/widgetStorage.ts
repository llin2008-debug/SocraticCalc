import { db } from '../db/database';
import { ensureDexieReady } from '../db/migration';
import { containsForbiddenKeysOrDeepNesting } from '../plugins/pluginRepo';

export const WIDGET_STATE_KEY_PREFIX = 'widget:';
export const MAX_WIDGET_STATE_SINGLE_BYTES = 128 * 1024;
export const MAX_WIDGET_STATE_PLUGIN_TOTAL_BYTES = 512 * 1024;
const WIDGET_STATE_FALLBACK_KEY = 'socraticcalc_widget_state_fallback_v1';

const encoder = new TextEncoder();

function makeStorageKey(instanceKey: string): string {
  return `${WIDGET_STATE_KEY_PREFIX}${instanceKey}`;
}

function utf8Bytes(str: string): number {
  return encoder.encode(str).byteLength;
}

function readFallbackMap(): Record<string, Record<string, unknown>> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(WIDGET_STATE_FALLBACK_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, Record<string, unknown>>)
      : {};
  } catch {
    return {};
  }
}

function writeFallbackMap(map: Record<string, Record<string, unknown>>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WIDGET_STATE_FALLBACK_KEY, JSON.stringify(map));
  } catch {
    throw new Error('本地存储空间已满，无法保存组件状态。');
  }
}

export async function loadWidgetState(
  pluginId: string,
  instanceKey: string
): Promise<unknown> {
  const fullKey = makeStorageKey(instanceKey);
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    const map = readFallbackMap();
    return map[pluginId]?.[fullKey] ?? null;
  }
  try {
    const row = await db.pluginData.get([pluginId, fullKey]);
    return row?.value ?? null;
  } catch {
    return null;
  }
}

export type SaveWidgetStateResult =
  | { ok: true; singleBytes: number; totalBytes: number }
  | { ok: false; error: string };

/**
 * 保存沙箱组件实例状态至 Dexie pluginData：
 * - 拦截原型污染与过深嵌套
 * - 单次 JSON UTF-8 ≤ 64 KB
 * - 按 pluginId 汇总所有 instanceKey 的 UTF-8 总和 ≤ 256 KB
 */
export async function saveWidgetState(
  pluginId: string,
  instanceKey: string,
  value: unknown
): Promise<SaveWidgetStateResult> {
  if (!pluginId || !instanceKey) {
    return { ok: false, error: '无效的组件 ID 或实例键。' };
  }
  if (containsForbiddenKeysOrDeepNesting(value)) {
    return {
      ok: false,
      error: '安全校验拦截：组件状态包含保留键或嵌套层级过深。'
    };
  }

  let serialized: string;
  try {
    serialized = JSON.stringify(value ?? null);
  } catch {
    return { ok: false, error: '组件状态无法序列化为 JSON。' };
  }

  const singleBytes = utf8Bytes(serialized);
  if (singleBytes > MAX_WIDGET_STATE_SINGLE_BYTES) {
    return {
      ok: false,
      error: `单次状态体积超出上限（${(singleBytes / 1024).toFixed(1)} KB > 64 KB），已拒绝覆盖。`
    };
  }

  const fullKey = makeStorageKey(instanceKey);
  const safeParsed = JSON.parse(serialized) as unknown;
  const ready = await ensureDexieReady();

  if (!ready.ok || ready.fallbackToLocalStorage) {
    const map = readFallbackMap();
    const bucket = { ...(map[pluginId] ?? {}) };
    let otherTotal = 0;
    for (const [k, v] of Object.entries(bucket)) {
      if (k === fullKey) continue;
      otherTotal += utf8Bytes(JSON.stringify(v ?? null));
    }
    const nextTotal = otherTotal + singleBytes;
    if (nextTotal > MAX_WIDGET_STATE_PLUGIN_TOTAL_BYTES) {
      return {
        ok: false,
        error: `该组件全部实例状态总体积超出上限（${(nextTotal / 1024).toFixed(1)} KB > 256 KB），已拒绝覆盖。`
      };
    }
    bucket[fullKey] = safeParsed;
    map[pluginId] = bucket;
    try {
      writeFallbackMap(map);
      return { ok: true, singleBytes, totalBytes: nextTotal };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : '保存组件状态失败。'
      };
    }
  }

  const existingRows = await db.pluginData
    .where('pluginId')
    .equals(pluginId)
    .toArray();
  let otherTotal = 0;
  for (const row of existingRows) {
    if (row.key === fullKey) continue;
    try {
      otherTotal += utf8Bytes(JSON.stringify(row.value ?? null));
    } catch {
      // 忽略损坏旧记录
    }
  }

  const nextTotal = otherTotal + singleBytes;
  if (nextTotal > MAX_WIDGET_STATE_PLUGIN_TOTAL_BYTES) {
    return {
      ok: false,
      error: `该组件全部实例状态总体积超出上限（${(nextTotal / 1024).toFixed(1)} KB > 256 KB），已拒绝覆盖。`
    };
  }

  try {
    await db.pluginData.put({
      pluginId,
      key: fullKey,
      value: safeParsed,
      updatedAt: new Date().toISOString()
    });
    return { ok: true, singleBytes, totalBytes: nextTotal };
  } catch {
    return { ok: false, error: 'IndexedDB 写入组件状态失败。' };
  }
}
