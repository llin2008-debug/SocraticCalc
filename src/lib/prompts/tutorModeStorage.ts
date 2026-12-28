/**
 * 解题对话「辅导模式」独立本地存储（v3-personal）
 * - 独立于冻结契约 src/types/settings.ts，不改动 Dexie SCHEMA_VERSION = 1
 * - 三档用户显式模式：
 *   - balanced（默认）：温和引导，取消机械 150 字硬限制与强行句尾反问，用户展示思路或卡点时顺畅接力讲解
 *   - direct：直接详解，适合考前快刷、核对作业答案与错题复盘，直接给完整推导与验算
 *   - strict：严格苏格拉底防剧透，完整保留 AC-2 原版硬锁节奏
 */

export type TutorGuidanceMode = 'balanced' | 'direct' | 'strict';

export const DEFAULT_TUTOR_GUIDANCE_MODE: TutorGuidanceMode = 'balanced';
export const TUTOR_GUIDANCE_MODE_STORAGE_KEY = 'socraticcalc_tutor_mode_v1';
export const TUTOR_GUIDANCE_MODE_EVENT = 'socraticcalc:tutor-mode-changed';

export interface TutorGuidanceModeOption {
  id: TutorGuidanceMode;
  label: string;
  shortLabel: string;
  description: string;
}

export const TUTOR_GUIDANCE_MODE_OPTIONS: ReadonlyArray<TutorGuidanceModeOption> = [
  {
    id: 'balanced',
    label: '温和引导',
    shortLabel: '温和',
    description: '首轮给清晰思路框架与起手变形，你贴出推导或卡点后顺畅讲透，不机械拉扯'
  },
  {
    id: 'direct',
    label: '直接详解',
    shortLabel: '详解',
    description: '考前快刷 / 核对答案模式：直接给出完整分步推导、最终答案与易错验算'
  },
  {
    id: 'strict',
    label: '严格防剧透',
    shortLabel: '严格',
    description: '原版严格苏格拉底硬锁：逐小步引导，需显式解锁才展示完整解答'
  }
];

export function sanitizeTutorGuidanceMode(raw: unknown): TutorGuidanceMode {
  if (raw === 'balanced' || raw === 'direct' || raw === 'strict') {
    return raw;
  }
  return DEFAULT_TUTOR_GUIDANCE_MODE;
}

export function loadTutorGuidanceMode(): TutorGuidanceMode {
  if (typeof window === 'undefined') return DEFAULT_TUTOR_GUIDANCE_MODE;
  try {
    const raw = window.localStorage.getItem(TUTOR_GUIDANCE_MODE_STORAGE_KEY);
    if (!raw) return DEFAULT_TUTOR_GUIDANCE_MODE;
    return sanitizeTutorGuidanceMode(raw.trim());
  } catch {
    return DEFAULT_TUTOR_GUIDANCE_MODE;
  }
}

export function saveTutorGuidanceMode(mode: TutorGuidanceMode): TutorGuidanceMode {
  const clean = sanitizeTutorGuidanceMode(mode);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(TUTOR_GUIDANCE_MODE_STORAGE_KEY, clean);
      window.dispatchEvent(
        new CustomEvent<TutorGuidanceMode>(TUTOR_GUIDANCE_MODE_EVENT, {
          detail: clean
        })
      );
    } catch {
      // 忽略隐私模式写入限制
    }
  }
  return clean;
}
