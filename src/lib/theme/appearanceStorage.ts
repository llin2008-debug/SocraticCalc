import type {
  AppearanceConfig,
  CustomFontScope,
  CustomThemeColors,
  ProseFontWeight,
  ReadingFontStyle,
  ThemeColorTokens,
  ThemeMode,
  ThemePresetDefinition,
  ThemePresetId
} from '../../types/personalization';
import {
  CUSTOM_FONT_FACE_NAME,
  sanitizeCustomFontFamily
} from './customFontLoader';

export const APPEARANCE_STORAGE_KEY = 'socraticcalc_appearance_v1';
export const APPEARANCE_CHANGE_EVENT = 'socraticcalc:appearance-change';
export const DEFAULT_ACTIVE_GEM_ID = 'builtin-gem-socratic';

export const BUILTIN_THEME_PRESETS: ReadonlyArray<ThemePresetDefinition> = [
  {
    id: 'parchment-light',
    name: '书院温润 · 浅',
    description: '去黄象牙白 · 低饱和赭石',
    mode: 'light',
    styleGroup: 'parchment',
    colors: {
      frame: '#F4F2ED',
      canvas: '#FCFBF9',
      surface: '#F0ECE4',
      border: '#EAE6DE',
      ink: '#1C1917',
      muted: '#635B52',
      accent: '#B85A34',
      accentHover: '#8E472A',
      accentSoft: '#F4E9DF'
    },
    brandColors: {
      bg: '#F9F6F0',
      ring: '#D2B093',
      integral: '#A65635',
      star: '#332A21'
    }
  },
  {
    id: 'parchment-dark',
    name: '书院温润 · 深',
    description: '暖炭夜读 · 柔和赤陶',
    mode: 'dark',
    styleGroup: 'parchment',
    colors: {
      frame: '#1A1714',
      canvas: '#141210',
      surface: '#211D19',
      border: '#2C2722',
      ink: '#EDE7DE',
      muted: '#A89E92',
      accent: '#D98555',
      accentHover: '#E09366',
      accentSoft: '#33251D'
    },
    brandColors: {
      bg: '#221E1A',
      ring: '#8D6B53',
      integral: '#D98555',
      star: '#F5EFE6'
    }
  },
  {
    id: 'crisp-light',
    name: '清爽锐利 · 浅',
    description: '纯白画布 · 现代锐利',
    mode: 'light',
    styleGroup: 'crisp',
    colors: {
      frame: '#F7F8FA',
      canvas: '#FFFFFF',
      surface: '#F1F3F6',
      border: '#E8EBF0',
      ink: '#0F172A',
      muted: '#526075',
      accent: '#2563EB',
      accentHover: '#1D4ED8',
      accentSoft: '#EEF4FF'
    },
    brandColors: {
      bg: '#EFF6FF',
      ring: '#8AB8FA',
      integral: '#2563EB',
      star: '#0F172A'
    }
  },
  {
    id: 'crisp-dark',
    name: '清爽锐利 · 深',
    description: '深曜蓝灰 · 克制品牌蓝',
    mode: 'dark',
    styleGroup: 'crisp',
    colors: {
      frame: '#101319',
      canvas: '#0B0D11',
      surface: '#161B24',
      border: '#202634',
      ink: '#F1F5F9',
      muted: '#94A3B8',
      accent: '#5B8DEF',
      accentHover: '#4C7EE3',
      accentSoft: '#172236'
    },
    brandColors: {
      bg: '#151C29',
      ring: '#526D96',
      integral: '#5B8DEF',
      star: '#F8FAFC'
    }
  }
];

const LEGACY_THEME_MIGRATION_MAP: Record<string, ThemePresetId> = {
  'light-warm': 'parchment-light',
  'light-clean': 'parchment-light',
  'dark-warm': 'parchment-dark',
  'dark-ink': 'parchment-dark'
};

export function isBuiltinThemeId(id: string): id is ThemePresetId {
  return BUILTIN_THEME_PRESETS.some((t) => t.id === id);
}

/**
 * 将已保存的旧主题 ID 平滑迁移至 4 套新内置主题 ID；
 * 自定义 theme 插件 ID 原样保留，交由插件水合后校验。
 */
export function migrateLegacyThemeId(
  rawId: unknown,
  fallbackMode?: ThemeMode
): string {
  if (typeof rawId !== 'string' || !rawId.trim()) {
    return fallbackMode === 'dark' ? 'parchment-dark' : 'parchment-light';
  }
  const trimmed = rawId.trim();
  if (isBuiltinThemeId(trimmed)) {
    return trimmed;
  }
  if (Object.prototype.hasOwnProperty.call(LEGACY_THEME_MIGRATION_MAP, trimmed)) {
    return LEGACY_THEME_MIGRATION_MAP[trimmed];
  }
  if (trimmed.startsWith('custom-') || trimmed.endsWith(':theme')) {
    return trimmed;
  }
  if (fallbackMode === 'dark' || /dark/i.test(trimmed)) {
    return 'parchment-dark';
  }
  return 'parchment-light';
}

export const READING_FONT_STACKS: Record<ReadingFontStyle, string> = {
  serif:
    "'Noto Serif SC', 'Source Han Serif SC', 'Songti SC', 'STSong', Georgia, serif",
  sans: "'HarmonyOS Sans SC', 'PingFang SC', 'Microsoft YaHei UI', system-ui, sans-serif"
};

export const DEFAULT_CUSTOM_FONT_SCOPE: CustomFontScope = 'reading';

const UI_FONT_FALLBACK_STACK =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif";

export function normalizeCustomFontScope(raw: unknown): CustomFontScope {
  if (raw === 'reading-display' || raw === 'global') {
    return raw;
  }
  return DEFAULT_CUSTOM_FONT_SCOPE;
}

export function hasCustomFontConfigured(
  config: Pick<AppearanceConfig, 'customFontFamily' | 'customFontAssetId'>
): boolean {
  return Boolean(
    config.customFontAssetId?.trim() ||
      sanitizeCustomFontFamily(config.customFontFamily)
  );
}

export function buildCustomUiFontStack(
  config: Pick<AppearanceConfig, 'customFontFamily' | 'customFontAssetId'>
): string {
  const parts: string[] = [];
  if (config.customFontAssetId?.trim()) {
    parts.push(`'${CUSTOM_FONT_FACE_NAME}'`);
  }
  const safeLocal = sanitizeCustomFontFamily(config.customFontFamily);
  if (safeLocal) {
    parts.push(`'${safeLocal}'`);
  }
  parts.push(UI_FONT_FALLBACK_STACK);
  return parts.join(', ');
}

export const DEFAULT_APPEARANCE_CONFIG: AppearanceConfig = {
  themeId: 'parchment-light',
  customColors: {},
  fontSize: 16,
  fontWeight: 400,
  katexScale: 1.0,
  fontStyle: 'serif',
  customFontScope: DEFAULT_CUSTOM_FONT_SCOPE,
  activeGemId: DEFAULT_ACTIVE_GEM_ID,
  flashcardPluginEnabled: true,
  memoryInjectionEnabled: true,
  sidebarCollapsed: false
};

const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

export function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR_REGEX.test(value.trim());
}

function normalizeHex(hex: string): string {
  return hex.trim().toLowerCase();
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = normalizeHex(hex).slice(1);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return [r, g, b];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clampByte = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0');
  return `#${clampByte(r)}${clampByte(g)}${clampByte(b)}`;
}

export function hexToRgbTriplet(hex: string): string {
  const [r, g, b] = parseHexRgb(hex);
  return `${r} ${g} ${b}`;
}

export function isHexDark(hex: string): boolean {
  const [r, g, b] = parseHexRgb(hex);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance < 0.5;
}

function mixHex(hexA: string, hexB: string, weightB: number): string {
  const [r1, g1, b1] = parseHexRgb(hexA);
  const [r2, g2, b2] = parseHexRgb(hexB);
  const w = Math.max(0, Math.min(1, weightB));
  return rgbToHex(
    r1 + (r2 - r1) * w,
    g1 + (g2 - g1) * w,
    b1 + (b2 - b1) * w
  );
}

export function deriveAccentHover(accentHex: string, darkMode: boolean): string {
  return darkMode
    ? mixHex(accentHex, '#ffffff', 0.16)
    : mixHex(accentHex, '#000000', 0.16);
}

export function deriveAccentSoft(
  accentHex: string,
  canvasHex: string,
  darkMode: boolean
): string {
  return mixHex(canvasHex, accentHex, darkMode ? 0.2 : 0.12);
}

export function deriveSurfaceFromCanvas(
  canvasHex: string,
  darkMode: boolean
): string {
  return darkMode
    ? mixHex(canvasHex, '#ffffff', 0.05)
    : mixHex(canvasHex, '#000000', 0.04);
}

export function deriveMutedFromInk(
  inkHex: string,
  canvasHex: string
): string {
  return mixHex(inkHex, canvasHex, 0.42);
}

function clampFontSize(val: unknown): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 16;
  return Math.max(14, Math.min(20, Math.round(val)));
}

function clampFontWeight(val: unknown): ProseFontWeight {
  if (val === 400 || val === 500 || val === 600) return val;
  return 400;
}

function clampKatexScale(val: unknown): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 1.0;
  return Number(Math.max(0.95, Math.min(1.25, val)).toFixed(2));
}

function normalizeCustomColors(raw: unknown): CustomThemeColors {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const out: CustomThemeColors = {};
  if (isValidHexColor(obj.frame)) out.frame = normalizeHex(obj.frame);
  if (isValidHexColor(obj.canvas)) out.canvas = normalizeHex(obj.canvas);
  if (isValidHexColor(obj.ink)) out.ink = normalizeHex(obj.ink);
  if (isValidHexColor(obj.accent)) out.accent = normalizeHex(obj.accent);
  return out;
}

export function getBuiltinThemePreset(id: string): ThemePresetDefinition {
  return (
    BUILTIN_THEME_PRESETS.find((t) => t.id === (id as ThemePresetId)) ??
    BUILTIN_THEME_PRESETS[0]
  );
}

export function resolveAppearanceTheme(
  config: AppearanceConfig,
  customThemes: ThemePresetDefinition[] = []
): {
  mode: ThemeMode;
  colors: ThemeColorTokens;
  matchedThemeId: string;
  isBuiltin: boolean;
  hasCustomColors: boolean;
} {
  const allThemes = [...BUILTIN_THEME_PRESETS, ...customThemes];
  const basePreset =
    allThemes.find((t) => t.id === config.themeId) ?? BUILTIN_THEME_PRESETS[0];
  const isBuiltin = !basePreset.isCustomPlugin && isBuiltinThemeId(basePreset.id);

  const custom = config.customColors ?? {};
  const hasCustomColors = Object.keys(normalizeCustomColors(custom)).length > 0;
  const canvas = isValidHexColor(custom.canvas)
    ? normalizeHex(custom.canvas)
    : basePreset.colors.canvas;
  const frame = isValidHexColor(custom.frame)
    ? normalizeHex(custom.frame)
    : basePreset.colors.frame;
  const ink = isValidHexColor(custom.ink)
    ? normalizeHex(custom.ink)
    : basePreset.colors.ink;
  const accent = isValidHexColor(custom.accent)
    ? normalizeHex(custom.accent)
    : basePreset.colors.accent;

  const mode: ThemeMode = isValidHexColor(custom.canvas)
    ? isHexDark(canvas)
      ? 'dark'
      : 'light'
    : basePreset.mode;

  const surface = isValidHexColor(custom.canvas)
    ? deriveSurfaceFromCanvas(canvas, mode === 'dark')
    : basePreset.colors.surface;
  const border =
    isValidHexColor(custom.canvas) || isValidHexColor(custom.ink)
      ? mixHex(canvas, ink, mode === 'dark' ? 0.14 : 0.12)
      : basePreset.colors.border ?? mixHex(canvas, ink, mode === 'dark' ? 0.14 : 0.12);
  const muted =
    isValidHexColor(custom.ink) || isValidHexColor(custom.canvas)
      ? deriveMutedFromInk(ink, canvas)
      : basePreset.colors.muted;
  const accentHover = isValidHexColor(custom.accent)
    ? deriveAccentHover(accent, mode === 'dark')
    : basePreset.colors.accentHover;
  const accentSoft =
    isValidHexColor(custom.accent) || isValidHexColor(custom.canvas)
      ? deriveAccentSoft(accent, canvas, mode === 'dark')
      : basePreset.colors.accentSoft;

  return {
    matchedThemeId: basePreset.id,
    isBuiltin,
    hasCustomColors,
    mode,
    colors: {
      frame,
      canvas,
      surface,
      border,
      ink,
      muted,
      accent,
      accentHover,
      accentSoft
    }
  };
}

export function buildReadingFontStack(
  config: Pick<
    AppearanceConfig,
    'fontStyle' | 'customFontFamily' | 'customFontAssetId'
  >
): string {
  const parts: string[] = [];
  if (config.customFontAssetId?.trim()) {
    parts.push(`'${CUSTOM_FONT_FACE_NAME}'`);
  }
  const safeLocal = sanitizeCustomFontFamily(config.customFontFamily);
  if (safeLocal) {
    parts.push(`'${safeLocal}'`);
  }
  parts.push(READING_FONT_STACKS[config.fontStyle === 'sans' ? 'sans' : 'serif']);
  return parts.join(', ');
}

const THEME_INLINE_VARS = [
  '--color-frame',
  '--color-canvas',
  '--color-surface',
  '--color-border',
  '--color-ink',
  '--color-muted',
  '--color-accent',
  '--color-accent-hover',
  '--color-accent-soft',
  '--bg',
  '--surface',
  '--surface-muted',
  '--border',
  '--text',
  '--text-muted',
  '--accent',
  '--accent-hover',
  '--accent-soft',
  '--brand-bg',
  '--brand-ring',
  '--brand-integral',
  '--brand-star'
] as const;

export function applyAppearanceToDocument(
  config: AppearanceConfig,
  customThemes: ThemePresetDefinition[] = []
): void {
  if (typeof document === 'undefined') return;
  const resolved = resolveAppearanceTheme(config, customThemes);
  const root = document.documentElement;
  const { colors, mode, isBuiltin, hasCustomColors, matchedThemeId } = resolved;

  const dataThemeValue = isBuiltin
    ? matchedThemeId
    : mode === 'dark'
      ? 'parchment-dark'
      : 'parchment-light';

  root.setAttribute('data-theme', dataThemeValue);
  root.setAttribute('data-theme-mode', mode);
  root.classList.toggle('dark', mode === 'dark');
  root.style.colorScheme = mode;

  if (isBuiltin && !hasCustomColors) {
    // 清除内联覆盖，确保 src/index.css 的 [data-theme="..."] 为唯一权威来源
    for (const varName of THEME_INLINE_VARS) {
      root.style.removeProperty(varName);
    }
  } else {
    const borderHex = colors.border ?? mixHex(colors.canvas, colors.ink, mode === 'dark' ? 0.14 : 0.12);
    root.style.setProperty('--color-frame', hexToRgbTriplet(colors.frame));
    root.style.setProperty('--color-canvas', hexToRgbTriplet(colors.canvas));
    root.style.setProperty('--color-surface', hexToRgbTriplet(colors.surface));
    root.style.setProperty('--color-border', hexToRgbTriplet(borderHex));
    root.style.setProperty('--color-ink', hexToRgbTriplet(colors.ink));
    root.style.setProperty('--color-muted', hexToRgbTriplet(colors.muted));
    root.style.setProperty('--color-accent', hexToRgbTriplet(colors.accent));
    root.style.setProperty(
      '--color-accent-hover',
      hexToRgbTriplet(colors.accentHover)
    );
    root.style.setProperty(
      '--color-accent-soft',
      hexToRgbTriplet(colors.accentSoft)
    );
    root.style.setProperty('--sidebar', colors.frame);
    root.style.setProperty('--bg', colors.canvas);
    root.style.setProperty('--surface', colors.canvas);
    root.style.setProperty('--surface-muted', colors.surface);
    root.style.setProperty('--border', borderHex);
    root.style.setProperty('--text', colors.ink);
    root.style.setProperty('--text-muted', colors.muted);
    root.style.setProperty('--accent', colors.accent);
    root.style.setProperty('--accent-hover', colors.accentHover);
    root.style.setProperty('--accent-soft', colors.accentSoft);
  }

  root.style.setProperty('--prose-font-size', `${clampFontSize(config.fontSize)}px`);
  root.style.setProperty(
    '--prose-font-weight',
    String(clampFontWeight(config.fontWeight))
  );
  root.style.setProperty(
    '--katex-scale',
    String(clampKatexScale(config.katexScale))
  );
  const readingFontStack = buildReadingFontStack(config);
  root.style.setProperty('--font-reading', readingFontStack);

  const hasCustomFont = hasCustomFontConfigured(config);
  const customFontScope = normalizeCustomFontScope(config.customFontScope);
  if (
    hasCustomFont &&
    (customFontScope === 'reading-display' || customFontScope === 'global')
  ) {
    root.style.setProperty('--font-display', readingFontStack);
  } else {
    root.style.removeProperty('--font-display');
  }
  if (hasCustomFont && customFontScope === 'global') {
    root.style.setProperty('--font-ui', buildCustomUiFontStack(config));
  } else {
    root.style.removeProperty('--font-ui');
  }

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', colors.frame);
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(APPEARANCE_CHANGE_EVENT));
  }
}

export function loadAppearanceConfig(): AppearanceConfig {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_APPEARANCE_CONFIG };
  }
  try {
    const raw = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_APPEARANCE_CONFIG };
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_APPEARANCE_CONFIG };
    }
    const safeCustomFont = sanitizeCustomFontFamily(parsed.customFontFamily);
    const customFontAssetId =
      typeof parsed.customFontAssetId === 'string' && parsed.customFontAssetId.trim()
        ? parsed.customFontAssetId.trim()
        : undefined;
    const customFontName =
      typeof parsed.customFontName === 'string' && parsed.customFontName.trim()
        ? parsed.customFontName.trim()
        : undefined;

    const rawCache =
      parsed.resolvedThemeCache &&
      typeof parsed.resolvedThemeCache === 'object' &&
      !Array.isArray(parsed.resolvedThemeCache)
        ? (parsed.resolvedThemeCache as Record<string, unknown>)
        : null;
    const fallbackMode: ThemeMode | undefined =
      rawCache?.mode === 'dark'
        ? 'dark'
        : rawCache?.mode === 'light'
          ? 'light'
          : undefined;
    const migratedThemeId = migrateLegacyThemeId(parsed.themeId, fallbackMode);

    return {
      themeId: migratedThemeId,
      customColors: normalizeCustomColors(parsed.customColors),
      fontSize: clampFontSize(parsed.fontSize),
      fontWeight: clampFontWeight(parsed.fontWeight),
      katexScale: clampKatexScale(parsed.katexScale),
      fontStyle: parsed.fontStyle === 'sans' ? 'sans' : 'serif',
      activeGemId:
        typeof parsed.activeGemId === 'string' && parsed.activeGemId.trim()
          ? parsed.activeGemId.trim()
          : DEFAULT_ACTIVE_GEM_ID,
      flashcardPluginEnabled:
        typeof parsed.flashcardPluginEnabled === 'boolean'
          ? parsed.flashcardPluginEnabled
          : true,
      memoryInjectionEnabled:
        typeof parsed.memoryInjectionEnabled === 'boolean'
          ? parsed.memoryInjectionEnabled
          : true,
      customFontFamily: safeCustomFont || undefined,
      customFontAssetId,
      customFontName: customFontAssetId ? customFontName : undefined,
      customFontScope: normalizeCustomFontScope(parsed.customFontScope),
      sidebarCollapsed: Boolean(parsed.sidebarCollapsed)
    };
  } catch {
    return { ...DEFAULT_APPEARANCE_CONFIG };
  }
}

export function saveAppearanceConfig(
  config: AppearanceConfig,
  customThemes: ThemePresetDefinition[] = []
): void {
  if (typeof window === 'undefined') return;
  const resolved = resolveAppearanceTheme(config, customThemes);
  const safeCustomFont = sanitizeCustomFontFamily(config.customFontFamily);
  const customFontAssetId = config.customFontAssetId?.trim() || undefined;
  const payload: AppearanceConfig = {
    themeId: config.themeId,
    customColors: normalizeCustomColors(config.customColors),
    fontSize: clampFontSize(config.fontSize),
    fontWeight: clampFontWeight(config.fontWeight),
    katexScale: clampKatexScale(config.katexScale),
    fontStyle: config.fontStyle === 'sans' ? 'sans' : 'serif',
    activeGemId: config.activeGemId || DEFAULT_ACTIVE_GEM_ID,
    flashcardPluginEnabled: Boolean(config.flashcardPluginEnabled),
    memoryInjectionEnabled:
      typeof config.memoryInjectionEnabled === 'boolean'
        ? config.memoryInjectionEnabled
        : true,
    ...(safeCustomFont ? { customFontFamily: safeCustomFont } : {}),
    ...(customFontAssetId
      ? {
          customFontAssetId,
          ...(config.customFontName?.trim()
            ? { customFontName: config.customFontName.trim() }
            : {})
        }
      : {}),
    customFontScope: normalizeCustomFontScope(config.customFontScope),
    sidebarCollapsed: Boolean(config.sidebarCollapsed),
    resolvedThemeCache: {
      mode: resolved.mode,
      colors: resolved.colors
    }
  };
  try {
    window.localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // 忽略局部存储异常
  }
}
