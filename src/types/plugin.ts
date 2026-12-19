import type { ThemeMode } from './personalization';
import type { SubjectType } from './rag';

export type DeclarativePluginType =
  | 'gem'
  | 'theme'
  | 'symbol-pack'
  | 'widget'
  | 'bundle'
  | 'skill';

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

export interface SkillPluginConfig {
  triggers: string[];
  instructions: string;
  preferredTools?: string[];
  badge?: string;
  suggestedSubject?: SubjectType | 'all';
}

export type BuiltinWidgetKey = 'function-plot';

export interface WidgetPluginConfig {
  /** HTML body 片段（严禁完整 <!doctype>/<html>/<head>/<body> 文档及 <base>/<meta refresh>） */
  html: string;
  css?: string;
  js?: string;
  defaultProps?: Record<string, unknown>;
  defaultHeight?: number;
  badge?: string;
  suggestedSubject?: SubjectType | 'all';
  /** 仅官方内置组件使用，用于懒加载 ?raw 源码 */
  builtinKey?: BuiltinWidgetKey;
}

export interface BundlePluginConfig {
  gem?: GemPluginConfig;
  theme?: ThemePluginConfig;
  'symbol-pack'?: SymbolPackPluginConfig;
  /** 静态快捷指令字符串数组（单包最多 6 条，单条 ≤ 120 字；仅作为普通 user 消息发送） */
  quickCommands?: string[];
  /** 引用已安装/内置 widget 的 ID（禁止内嵌 widget 源码） */
  widgetIds?: string[];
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

export interface WidgetPlugin extends DeclarativePluginBase {
  type: 'widget';
  config: WidgetPluginConfig;
}

export interface BundlePlugin extends DeclarativePluginBase {
  type: 'bundle';
  config: BundlePluginConfig;
}

export interface SkillPlugin extends DeclarativePluginBase {
  type: 'skill';
  config: SkillPluginConfig;
}

export type DeclarativePlugin =
  | GemPlugin
  | ThemePlugin
  | SymbolPackPlugin
  | WidgetPlugin
  | BundlePlugin
  | SkillPlugin;

export interface ActiveQuickCommand {
  id: string;
  bundleId: string;
  bundleName: string;
  text: string;
}

export interface BundleWidgetRefStatus {
  widgetId: string;
  status: 'enabled' | 'disabled' | 'missing' | 'retired';
  widgetName?: string;
}

export type PluginValidationResult =
  | { ok: true; plugin: DeclarativePlugin }
  | { ok: false; error: string };
