/**
 * Phase 4 Agent Tool-Calling、工具时间线与安全撤销/确认元数据契约
 */
import type { DeclarativePlugin, DeclarativePluginType } from './plugin';
import type { SubjectType } from './rag';

export interface LlmToolFunctionSchema {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LlmToolDefinition {
  type: 'function';
  function: LlmToolFunctionSchema;
}

export type LlmToolChoice =
  | 'auto'
  | 'none'
  | 'required'
  | { type: 'function'; function: { name: string } };

export interface LlmToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
  /** 上游模型扩展字段（如 Gemini 2.5/3 OpenAI 兼容模式回传必填的 extra_content.google.thought_signature） */
  extra_content?: Record<string, unknown>;
}

export type AgentToolName =
  | 'search_local_exams'
  | 'query_mistakes'
  | 'list_due_flashcards'
  | 'web_search'
  | 'create_study_doc'
  | 'create_flashcards'
  | 'save_learner_memory'
  | 'install_declarative_plugin'
  | 'render_interactive_widget'
  | 'render_canvas_artifact'
  | 'verify_math_numerically';

export type AgentToolStatus =
  | 'running'
  | 'success'
  | 'error'
  | 'pending_confirm'
  | 'installed'
  | 'dismissed'
  | 'undone';

export type ToolUndoAction =
  | {
      type: 'delete_study_doc';
      docId: string;
      title?: string;
    }
  | {
      type: 'delete_flashcards';
      cardIds: string[];
    }
  | {
      type: 'delete_memory';
      memoryId: string;
      topic?: string;
    };

export type ToolViewAction = {
  type: 'open_tab';
  tab: 'rag' | 'flashcards' | 'memory' | 'notebook';
  label: string;
};

export interface PendingPluginInstallMeta {
  pluginId: string;
  pluginType: DeclarativePluginType;
  name: string;
  description?: string;
  rawJson: string;
  byteSize: number;
  previewPlugin?: DeclarativePlugin;
  /** 本轮或历史工具链曾调用过 web_search 时置为 true，刷新保留警示 */
  fromWebSearch?: boolean;
  status: 'pending' | 'installed' | 'dismissed';
}

/** 仅持久化轻量引用元数据，严禁在 toolTrace 中存储 widget 源码 */
export interface WidgetRenderMeta {
  widgetId: string;
  title?: string;
  props?: Record<string, unknown>;
  instanceKey: string;
}

/** 仅持久化轻量 Canvas 引用元数据，源码存入 Dexie pluginData (builtin-canvas-artifacts) */
export interface CanvasArtifactMeta {
  artifactId: string;
  title: string;
  summary?: string;
  skillName?: string;
  fromWebSearch?: boolean;
  instanceKey: string;
  /** 仅官方内置 demoMode 剧本置 true，AI 动态生成一律 false（默认点击运行） */
  isOfficialDemo?: boolean;
}

export interface MathVerifySamplePointMeta {
  x?: number;
  actual?: number;
  expected?: number;
  error?: number;
  label?: string;
}

/** 仅持久化轻量数学数值验算元数据 */
export interface MathVerificationMeta {
  verified: boolean;
  mode: string;
  validPoints?: number;
  maxError?: number;
  computedValue?: number;
  expectedValue?: number;
  summary?: string;
  samples?: MathVerifySamplePointMeta[];
}

export interface AgentToolTraceEntry {
  id: string;
  toolName: AgentToolName | string;
  label: string;
  status: AgentToolStatus;
  durationMs: number;
  summary: string;
  step?: number;
  isDemo?: boolean;
  undoAction?: ToolUndoAction;
  undone?: boolean;
  viewAction?: ToolViewAction;
  pendingInstall?: PendingPluginInstallMeta;
  widgetRender?: WidgetRenderMeta;
  canvasArtifact?: CanvasArtifactMeta;
  mathVerification?: MathVerificationMeta;
}

export interface AgentRunResult {
  content: string;
  reasoning?: string;
  toolTrace: AgentToolTraceEntry[];
  toolsDegraded?: boolean;
  compacted?: boolean;
  compactedSummary?: string;
  compactedCount?: number;
  isDemo?: boolean;
  subject?: SubjectType;
}
