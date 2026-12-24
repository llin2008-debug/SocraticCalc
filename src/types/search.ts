/**
 * Phase 4 / 5.5 联网搜索与固定三档配额类型（独立于冻结契约 src/types/settings.ts）
 */

export type SearchProvider = 'auto' | 'bocha' | 'tavily' | 'open';

export type QuotaTier = 'lite' | 'standard' | 'heavy';

export interface SearchAndAgentConfig {
  provider: SearchProvider;
  bochaApiKey: string;
  tavilyApiKey: string;
  agentToolsEnabled: boolean;
  quotaTier: QuotaTier;
}

export interface QuotaTierLimits {
  tier: QuotaTier;
  label: string;
  targetModelHint: string;
  maxToolOutputChars: number;
  maxAgentSteps: number;
  keepRecentToolSteps: number;
  oldToolSummaryMaxChars: number;
  maxMemoryInjectCount: number;
  minPreferenceMemoryCount: number;
  maxPluginJsonBytes: number;
  maxWidgetJsonBytes: number;
  /** AI 生成组件 / 分屏 Canvas 的单条上限（lite/standard 为 64 KB，heavy 为 128 KB） */
  maxAiWidgetJsonBytes: number;
  compactTriggerTokens: number;
  compactTriggerChars: number;
  compactFallbackMsgCount: number;
  compactKeepRecentMsgs: number;
}

export interface WebSearchResultItem {
  title: string;
  snippet: string;
  url: string;
}

export interface WebSearchResponse {
  provider: 'bocha' | 'tavily' | 'open' | 'none';
  results: WebSearchResultItem[];
  fallback?: 'local_only';
  warning?: string;
}
