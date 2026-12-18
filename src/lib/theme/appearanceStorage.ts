import type {
  AppearanceConfig,
  CustomThemeColors,
  ProseFontWeight,
  ReadingFontStyle,
  ThemeColorTokens,
  ThemeMode,
  ThemePresetDefinition,
  ThemePresetId
} from '../../types/personalization';

export const APPEARANCE_STORAGE_KEY = 'socraticcalc_appearance_v1';
export const APPEARANCE_CHANGE_EVENT = 'socraticcalc:appearance-change';
export const DEFAULT_ACTIVE_GEM_ID = 'builtin-gem-socratic';

export const BUILTIN_THEME_PRESETS: ReadonlyArray<ThemePresetDefinition> = [
  {
    id: 'light-warm',
    name: '暖纸书卷',
    description: '米白画布配暖赭石（默认）',
    mode: 'light',
    colors: {
      frame: '#efebe2',
      canvas: '#fbf9f5',
      surface: '#f5f1e8',
      ink: '#1c1a17',
      muted: '#6e675e',
      accent: '#a65d37',
      accentHover: '#8f4e2c',
      accentSoft: '#f3e6db'
    }
  },
  {
    id: 'light-clean',
    name: '清爽素纸',
    description: '高对比纯白纸面配暖赭石',
    mode: 'light',
    colors: {
      frame: '#f2f2f0',
      canvas: '#ffffff',
      surface: '#f6f6f4',
      ink: '#1c1a17',
      muted: '#6b6a65',
      accent: '#a65d37',
      accentHover: '#8f4e2c',
      accentSoft: '#f5eae1'
    }
  },
  {
    id: 'dark-warm',
    name: '暖炭夜读',
    description: '低眩光暖炭夜读与提亮赭石',
    mode: 'dark',
    colors: {
      frame: '#141311',
      canvas: '#1c1b18',
      surface: '#24221e',
      ink: '#e6e0d6',
      muted: '#a39b8f',
      accent: '#d0875b',
      accentHover: '#df996e',
      accentSoft: '#33251c'
    }
  },
  {
    id: 'dark-ink',
    name: '深墨护眼',
    description: '冷静深墨底色与柔和暖赭石',
    mode: 'dark',
    colors: {
      frame: '#0f1112',
      canvas: '#16191b',
      surface: '#1e2225',
      ink: '#dfe3e6',
      muted: '#949ea6',
      accent: '#c98055',
      accentHover: '#d89268',
      accentSoft: '#2e221b'
    }
  }
];

export const READING_FONT_STACKS: Record<ReadingFontStyle, string> = {
  serif:
    "'Songti SC', 'Noto Serif SC', 'STSong', 'Source Han Serif SC', Georgia, 'Times New Roman', serif",
  sans: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif"
};

export const DEFAULT_APPEARANCE_CONFIG: AppearanceConfig = {
  themeId: 'light-warm',
  customColors: {},
  fontSize: 16,
  fontWeight: 500,
  katexScale: 1.0,
  fontStyle: 'sans',
  activeGemId: DEFAULT_ACTIVE_GEM_ID,
  flashcardPluginEnabled: true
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
  return 500;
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
): { mode: ThemeMode; colors: ThemeColorTokens; matchedThemeId: string } {
  const allThemes = [...BUILTIN_THEME_PRESETS, ...customThemes];
  const basePreset =
    allThemes.find((t) => t.id === config.themeId) ?? BUILTIN_THEME_PRESETS[0];

  const custom = config.customColors ?? {};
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
    mode,
    colors: {
      frame,
      canvas,
      surface,
      ink,
      muted,
      accent,
      accentHover,
      accentSoft
    }
  };
}

export function applyAppearanceToDocument(
  config: AppearanceConfig,
  customThemes: ThemePresetDefinition[] = []
): void {
  if (typeof document === 'undefined') return;
  const resolved = resolveAppearanceTheme(config, customThemes);
  const root = document.documentElement;
  const { colors, mode } = resolved;

  root.style.setProperty('--color-frame', hexToRgbTriplet(colors.frame));
  root.style.setProperty('--color-canvas', hexToRgbTriplet(colors.canvas));
  root.style.setProperty('--color-surface', hexToRgbTriplet(colors.surface));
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

  root.style.setProperty('--prose-font-size', `${clampFontSize(config.fontSize)}px`);
  root.style.setProperty(
    '--prose-font-weight',
    String(clampFontWeight(config.fontWeight))
  );
  root.style.setProperty(
    '--katex-scale',
    String(clampKatexScale(config.katexScale))
  );
  root.style.setProperty(
    '--font-reading',
    READING_FONT_STACKS[config.fontStyle === 'serif' ? 'serif' : 'sans']
  );

  root.classList.toggle('dark', mode === 'dark');
  root.setAttribute('data-theme-mode', mode);
  root.style.colorScheme = mode;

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
    return {
      themeId:
        typeof parsed.themeId === 'string' && parsed.themeId.trim()
          ? parsed.themeId.trim()
          : DEFAULT_APPEARANCE_CONFIG.themeId,
      customColors: normalizeCustomColors(parsed.customColors),
      fontSize: clampFontSize(parsed.fontSize),
      fontWeight: clampFontWeight(parsed.fontWeight),
      katexScale: clampKatexScale(parsed.katexScale),
      fontStyle: parsed.fontStyle === 'serif' ? 'serif' : 'sans',
      activeGemId:
        typeof parsed.activeGemId === 'string' && parsed.activeGemId.trim()
          ? parsed.activeGemId.trim()
          : DEFAULT_ACTIVE_GEM_ID,
      flashcardPluginEnabled:
        typeof parsed.flashcardPluginEnabled === 'boolean'
          ? parsed.flashcardPluginEnabled
          : true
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
  const payload: AppearanceConfig = {
    themeId: config.themeId,
    customColors: normalizeCustomColors(config.customColors),
    fontSize: clampFontSize(config.fontSize),
    fontWeight: clampFontWeight(config.fontWeight),
    katexScale: clampKatexScale(config.katexScale),
    fontStyle: config.fontStyle === 'serif' ? 'serif' : 'sans',
    activeGemId: config.activeGemId || DEFAULT_ACTIVE_GEM_ID,
    flashcardPluginEnabled: Boolean(config.flashcardPluginEnabled),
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
