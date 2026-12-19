/**
 * Phase 4 联网搜索与固定两档配额类型（独立于冻结契约 src/types/settings.ts）
 */

export type SearchProvider = 'auto' | 'bocha' | 'tavily' | 'open';

export type QuotaTier = 'lite' | 'standard';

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
