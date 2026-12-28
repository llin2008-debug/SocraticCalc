/**
 * 个性化外观、排版与插件启用偏好类型（独立于冻结契约 src/types/settings.ts）
 */

export type ThemePresetId =
  | 'parchment-light'
  | 'parchment-dark'
  | 'crisp-light'
  | 'crisp-dark';

export type ThemeStyleGroup = 'parchment' | 'crisp';

export type ThemeMode = 'light' | 'dark';

export type ReadingFontStyle = 'serif' | 'sans';

export type ProseFontWeight = 400 | 500 | 600;

export type CustomFontScope = 'reading' | 'reading-display' | 'global';

export interface ThemeColorTokens {
  frame: string;
  canvas: string;
  surface: string;
  border?: string;
  ink: string;
  muted: string;
  accent: string;
  accentHover: string;
  accentSoft: string;
}

export interface BrandLogoColors {
  bg: string;
  ring: string;
  integral: string;
  star: string;
}

export type CustomThemeColors = Partial<
  Pick<ThemeColorTokens, 'frame' | 'canvas' | 'ink' | 'accent'>
>;

export interface ThemePresetDefinition {
  id: string;
  name: string;
  description: string;
  mode: ThemeMode;
  styleGroup?: ThemeStyleGroup;
  colors: ThemeColorTokens;
  brandColors?: BrandLogoColors;
  isCustomPlugin?: boolean;
}

export interface ResolvedThemeCache {
  mode: ThemeMode;
  colors: ThemeColorTokens;
}

export interface AppearanceConfig {
  themeId: string;
  customColors: CustomThemeColors;
  fontSize: number;
  fontWeight: ProseFontWeight;
  katexScale: number;
  fontStyle: ReadingFontStyle;
  activeGemId: string;
  flashcardPluginEnabled: boolean;
  memoryInjectionEnabled: boolean;
  customFontFamily?: string;
  customFontAssetId?: string;
  customFontName?: string;
  customFontScope?: CustomFontScope;
  sidebarCollapsed?: boolean;
  resolvedThemeCache?: ResolvedThemeCache;
}
