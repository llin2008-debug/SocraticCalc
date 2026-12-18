import type { ThemeMode } from './personalization';
import type { SubjectType } from './rag';

export type DeclarativePluginType = 'gem' | 'theme' | 'symbol-pack';

export interface GemPluginConfig {
  strategyPrompt: string;
  badge?: string;
  boundRagDocIds?: string[];
  suggestedSubject?: SubjectType | 'all';
}

export interface ThemePluginConfig {
  mode: ThemeMode;
  colors: {
    frame: string;
    canvas: string;
    surface: string;
    ink: string;
    muted: string;
    accent: string;
    accentHover?: string;
    accentSoft?: string;
  };
}

export interface SymbolPackItemConfig {
  id: string;
  label: string;
  latex: string;
  title?: string;
  slotOffset?: number;
  secondSlotOffset?: number;
}

export interface SymbolPackPluginConfig {
  groupLabel: string;
  items: SymbolPackItemConfig[];
}

interface DeclarativePluginBase {
  id: string;
  name: string;
  description?: string;
  version?: string;
  author?: string;
  enabled: boolean;
  builtin?: boolean;
  updatedAt: string;
}

export interface GemPlugin extends DeclarativePluginBase {
  type: 'gem';
  config: GemPluginConfig;
}

export interface ThemePlugin extends DeclarativePluginBase {
  type: 'theme';
  config: ThemePluginConfig;
}

export interface SymbolPackPlugin extends DeclarativePluginBase {
  type: 'symbol-pack';
  config: SymbolPackPluginConfig;
}

export type DeclarativePlugin = GemPlugin | ThemePlugin | SymbolPackPlugin;

export type PluginValidationResult =
  | { ok: true; plugin: DeclarativePlugin }
  | { ok: false; error: string };
