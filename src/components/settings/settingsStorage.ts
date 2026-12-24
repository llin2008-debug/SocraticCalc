import type {
  AppSettings,
  ModelConfig,
  TutorToneConfig,
  TutorTonePreset
} from '../../types/settings';

export const SETTINGS_STORAGE_KEY = 'socraticcalc_settings_v1';
export const LEGACY_DEMO_MODE_KEY = 'socraticcalc_demo_mode';
export const MAX_CUSTOM_TONE_LENGTH = 30;

export type ProviderPresetId = 'gemini' | 'deepseek' | 'custom';

export interface ModelProviderPreset {
  id: ProviderPresetId;
  label: string;
  shortLabel: string;
  baseUrl: string;
  defaultModel: string;
  hint: string;
}

export const MODEL_PROVIDER_PRESETS: ModelProviderPreset[] = [
  {
    id: 'gemini',
    label: 'Google Gemini 兼容接口',
    shortLabel: 'Gemini 兼容',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    defaultModel: 'gemini-4-hydrogen',
    hint: 'OpenAI 兼容端点，建议模型 gemini-4-hydrogen（或 gemini-3.8-flash）'
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    shortLabel: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-flash',
    hint: '官方接口，默认 deepseek-flash（原生支持识图）'
  },
  {
    id: 'custom',
    label: '自定义',
    shortLabel: '自定义',
    baseUrl: '',
    defaultModel: '',
    hint: '填写任意 OpenAI 兼容服务地址与模型名'
  }
];

export interface TutorTonePresetOption {
  id: TutorTonePreset;
  label: string;
  description: string;
}

export const TUTOR_TONE_PRESETS: TutorTonePresetOption[] = [
  {
    id: 'encouraging',
    label: '温和鼓励',
    description: '耐心拆解卡点，肯定每一步思路推进'
  },
  {
    id: 'rigorous',
    label: '严谨导师',
    description: '注重定义条件、定理前提与边界检查'
  },
  {
    id: 'concise',
    label: '极简直球',
    description: '减少铺垫，直接提示关键转化下一步'
  },
  {
    id: 'casual',
    label: '轻松学长',
    description: '口语化类比讲解，降低畏难情绪'
  }
];

export const DEFAULT_APP_SETTINGS: AppSettings = {
  modelConfig: {
    baseUrl: '',
    apiKey: '',
    model: '',
    demoMode: true
  },
  toneConfig: {
    preset: 'encouraging',
    customNote: ''
  },
  enableRag: true
};

const VALID_TONE_PRESETS = new Set<TutorTonePreset>([
  'encouraging',
  'rigorous',
  'concise',
  'casual'
]);

/** 按 Unicode 字符数统计长度（避免把 emoji 或生僻字拆半） */
export function countChars(text: string): number {
  return Array.from(text).length;
}

/** 按字符数裁剪自定义语气补充，默认上限 30 字 */
export function clampCustomNote(
  text: string,
  maxLength: number = MAX_CUSTOM_TONE_LENGTH
): string {
  return Array.from(text).slice(0, maxLength).join('');
}

/** 根据当前 Base URL 自动识别对应的快捷预设 */
export function detectProviderPresetId(baseUrl: string): ProviderPresetId {
  const normalized = baseUrl.trim().replace(/\/+$/, '').toLowerCase();
  if (!normalized) return 'custom';

  for (const preset of MODEL_PROVIDER_PRESETS) {
    if (preset.id === 'custom') continue;
    const presetUrl = preset.baseUrl.trim().replace(/\/+$/, '').toLowerCase();
    if (normalized === presetUrl || normalized === `${presetUrl}/chat/completions`) {
      return preset.id;
    }
  }
  return 'custom';
}

function readLegacyDemoMode(): boolean | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const legacy = window.localStorage.getItem(LEGACY_DEMO_MODE_KEY);
    if (legacy === 'true') return true;
    if (legacy === 'false') return false;
  } catch {
    return undefined;
  }
  return undefined;
}

function normalizeModelConfig(raw: unknown, fallbackDemoMode: boolean): ModelConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    baseUrl: typeof obj.baseUrl === 'string' ? obj.baseUrl : '',
    apiKey: typeof obj.apiKey === 'string' ? obj.apiKey : '',
    model: typeof obj.model === 'string' ? obj.model : '',
    demoMode: typeof obj.demoMode === 'boolean' ? obj.demoMode : fallbackDemoMode
  };
}

function normalizeToneConfig(raw: unknown): TutorToneConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const preset =
    typeof obj.preset === 'string' && VALID_TONE_PRESETS.has(obj.preset as TutorTonePreset)
      ? (obj.preset as TutorTonePreset)
      : DEFAULT_APP_SETTINGS.toneConfig.preset;

  const customNote =
    typeof obj.customNote === 'string'
      ? clampCustomNote(obj.customNote, MAX_CUSTOM_TONE_LENGTH)
      : '';

  return { preset, customNote };
}

/**
 * 从浏览器 localStorage 读取应用设置；支持旧版 demoMode 键平滑迁移与异常安全回退
 */
export function loadAppSettings(): AppSettings {
  const legacyDemo = readLegacyDemoMode();
  const fallbackDemoMode =
    legacyDemo ?? DEFAULT_APP_SETTINGS.modelConfig.demoMode;

  if (typeof window === 'undefined') {
    return {
      modelConfig: { ...DEFAULT_APP_SETTINGS.modelConfig, demoMode: fallbackDemoMode },
      toneConfig: { ...DEFAULT_APP_SETTINGS.toneConfig },
      enableRag: DEFAULT_APP_SETTINGS.enableRag
    };
  }

  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) {
      return {
        modelConfig: { ...DEFAULT_APP_SETTINGS.modelConfig, demoMode: fallbackDemoMode },
        toneConfig: { ...DEFAULT_APP_SETTINGS.toneConfig },
        enableRag: DEFAULT_APP_SETTINGS.enableRag
      };
    }

    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Invalid settings structure');
    }

    return {
      modelConfig: normalizeModelConfig(parsed.modelConfig, fallbackDemoMode),
      toneConfig: normalizeToneConfig(parsed.toneConfig),
      enableRag:
        typeof parsed.enableRag === 'boolean'
          ? parsed.enableRag
          : DEFAULT_APP_SETTINGS.enableRag
    };
  } catch {
    return {
      modelConfig: { ...DEFAULT_APP_SETTINGS.modelConfig, demoMode: fallbackDemoMode },
      toneConfig: { ...DEFAULT_APP_SETTINGS.toneConfig },
      enableRag: DEFAULT_APP_SETTINGS.enableRag
    };
  }
}

/**
 * 将应用设置持久化至浏览器 localStorage（异常静默兜底）
 */
export function saveAppSettings(settings: AppSettings): void {
  if (typeof window === 'undefined') return;
  const normalized: AppSettings = {
    modelConfig: {
      baseUrl: settings.modelConfig.baseUrl,
      apiKey: settings.modelConfig.apiKey,
      model: settings.modelConfig.model,
      demoMode: settings.modelConfig.demoMode
    },
    toneConfig: {
      preset: settings.toneConfig.preset,
      customNote: clampCustomNote(settings.toneConfig.customNote, MAX_CUSTOM_TONE_LENGTH)
    },
    enableRag: settings.enableRag
  };

  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
    window.localStorage.setItem(
      LEGACY_DEMO_MODE_KEY,
      String(normalized.modelConfig.demoMode)
    );
  } catch {
    // 忽略隐私/无痕模式或存储空间满引起的写入异常
  }
}
