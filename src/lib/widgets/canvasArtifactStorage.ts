import { db } from '../db/database';
import { ensureDexieReady } from '../db/migration';
import { validateWidgetHtmlFragment } from '../plugins/pluginRepo';
import type { WidgetSourceBundle } from './widgetSrcdocBuilder';

export const CANVAS_ARTIFACT_PLUGIN_ID = 'builtin-canvas-artifacts';
export const CANVAS_ARTIFACT_KEY_PREFIX = 'artifact:';
export const OFFICIAL_DEMO_CANVAS_ID = 'demo-canvas-quadratic-form';
export const OFFICIAL_DEMO_TAYLOR_CANVAS_ID = 'demo-canvas-taylor-expansion';
export const OFFICIAL_DEMO_CANVAS_IDS = [
  OFFICIAL_DEMO_CANVAS_ID,
  OFFICIAL_DEMO_TAYLOR_CANVAS_ID
] as const;
export type OfficialDemoCanvasId = (typeof OFFICIAL_DEMO_CANVAS_IDS)[number];

export function isOfficialDemoCanvasId(
  artifactId: string | undefined | null
): artifactId is OfficialDemoCanvasId {
  return (
    typeof artifactId === 'string' &&
    (OFFICIAL_DEMO_CANVAS_IDS as readonly string[]).includes(artifactId)
  );
}

const CANVAS_ARTIFACT_FALLBACK_KEY = 'socraticcalc_canvas_artifacts_fallback_v1';

export interface StoredCanvasArtifactRecord extends WidgetSourceBundle {
  artifactId: string;
  title: string;
  summary?: string;
  skillName?: string;
  fromWebSearch?: boolean;
  isOfficialDemo?: boolean;
  byteSize: number;
  updatedAt: string;
}

const encoder = new TextEncoder();

function makeArtifactKey(artifactId: string): string {
  return `${CANVAS_ARTIFACT_KEY_PREFIX}${artifactId}`;
}

function readFallbackMap(): Record<string, StoredCanvasArtifactRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(CANVAS_ARTIFACT_FALLBACK_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, StoredCanvasArtifactRecord>)
      : {};
  } catch {
    return {};
  }
}

function writeFallbackMap(map: Record<string, StoredCanvasArtifactRecord>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      CANVAS_ARTIFACT_FALLBACK_KEY,
      JSON.stringify(map)
    );
  } catch {
    throw new Error('本地存储空间已满，无法保存分屏 Canvas 源码。');
  }
}

export function generateCanvasArtifactId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `cv_${crypto.randomUUID()}`;
  }
  return `cv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export type SaveCanvasArtifactResult =
  | { ok: true; record: StoredCanvasArtifactRecord }
  | { ok: false; error: string };

/**
 * 将 Canvas 源码单独存入 Dexie pluginData (pluginId='builtin-canvas-artifacts')，
 * 严禁把源码写入会话消息的 toolTrace。
 */
export async function saveCanvasArtifact(
  input: {
    artifactId: string;
    title: string;
    html: string;
    css?: string;
    js?: string;
    summary?: string;
    skillName?: string;
    fromWebSearch?: boolean;
    isOfficialDemo?: boolean;
  },
  maxBytes: number
): Promise<SaveCanvasArtifactResult> {
  const htmlCheck = validateWidgetHtmlFragment(input.html);
  if (!htmlCheck.ok) {
    return { ok: false, error: htmlCheck.error };
  }

  const record: StoredCanvasArtifactRecord = {
    artifactId: input.artifactId,
    title: input.title.trim().slice(0, 60) || '交互式数学 Canvas',
    html: input.html,
    css: input.css ?? '',
    js: input.js ?? '',
    summary: input.summary?.trim().slice(0, 200) || undefined,
    skillName: input.skillName?.trim().slice(0, 48) || undefined,
    fromWebSearch: input.fromWebSearch === true ? true : undefined,
    isOfficialDemo: input.isOfficialDemo === true ? true : undefined,
    byteSize: 0,
    updatedAt: new Date().toISOString()
  };

  const payloadBytes = encoder.encode(
    JSON.stringify({ html: record.html, css: record.css, js: record.js })
  ).byteLength;
  record.byteSize = payloadBytes;

  if (payloadBytes > maxBytes) {
    return {
      ok: false,
      error: `Canvas 源码体积超出当前档位上限（${(payloadBytes / 1024).toFixed(1)} KB > ${Math.round(maxBytes / 1024)} KB），请精简或切换至更高配额档位。`
    };
  }

  const ready = await ensureDexieReady();
  const key = makeArtifactKey(record.artifactId);

  if (!ready.ok || ready.fallbackToLocalStorage) {
    const map = readFallbackMap();
    map[record.artifactId] = record;
    try {
      writeFallbackMap(map);
      return { ok: true, record };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : '保存 Canvas 源码失败。'
      };
    }
  }

  try {
    await db.pluginData.put({
      pluginId: CANVAS_ARTIFACT_PLUGIN_ID,
      key,
      value: record,
      updatedAt: record.updatedAt
    });
    return { ok: true, record };
  } catch {
    return { ok: false, error: 'IndexedDB 写入 Canvas 工件失败。' };
  }
}

export async function loadCanvasArtifact(
  artifactId: string
): Promise<StoredCanvasArtifactRecord | null> {
  if (!artifactId) return null;

  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    const found = readFallbackMap()[artifactId];
    if (found) return found;
  } else {
    try {
      const row = await db.pluginData.get([
        CANVAS_ARTIFACT_PLUGIN_ID,
        makeArtifactKey(artifactId)
      ]);
      if (row?.value && typeof row.value === 'object') {
        return row.value as StoredCanvasArtifactRecord;
      }
    } catch {
      // 回退官方演示
    }
  }

  // 官方预置演示 Canvas 若被清理或缺失，支持按需懒加载恢复
  if (artifactId === OFFICIAL_DEMO_CANVAS_ID) {
    const mod = await import('./demo/quadraticFormCanvasLoader');
    const src = mod.QUADRATIC_FORM_CANVAS_SOURCE;
    return {
      artifactId: OFFICIAL_DEMO_CANVAS_ID,
      title: '正交变换法 vs 配方法：二次型几何变形对比',
      summary: '固定坐标轴 (y₁, y₂)，拖动滑块 t ∈ [0, 1] 同屏对比椭圆刚体旋转（保形保角）与剪切畸变（主轴不再垂直）。',
      skillName: '数学几何可视化 Skill',
      isOfficialDemo: true,
      html: src.html,
      css: src.css,
      js: src.js,
      byteSize: encoder.encode(JSON.stringify(src)).byteLength,
      updatedAt: new Date().toISOString()
    };
  }

  if (artifactId === OFFICIAL_DEMO_TAYLOR_CANVAS_ID) {
    const mod = await import('./demo/taylorExpansionCanvasLoader');
    const src = mod.TAYLOR_EXPANSION_CANVAS_SOURCE;
    return {
      artifactId: OFFICIAL_DEMO_TAYLOR_CANVAS_ID,
      title: '泰勒展开逐阶逼近与截断误差可视化',
      summary:
        '一键切换 sin x、eˣ 与 ln(1+x)，拖动阶数 n 与观察点 x₀ 直观查看多项式逐阶贴合、截断误差带与收敛边界。',
      skillName: '数学几何可视化 Skill',
      isOfficialDemo: true,
      html: src.html,
      css: src.css,
      js: src.js,
      byteSize: encoder.encode(JSON.stringify(src)).byteLength,
      updatedAt: new Date().toISOString()
    };
  }

  return null;
}
