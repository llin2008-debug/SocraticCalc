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
}

export type AgentToolName =
  | 'search_local_exams'
  | 'query_mistakes'
  | 'list_due_flashcards'
  | 'web_search'
  | 'create_study_doc'
  | 'create_flashcards'
  | 'save_learner_memory'
  | 'install_declarative_plugin';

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
  status: 'pending' | 'installed' | 'dismissed';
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
}

export interface AgentRunResult {
  content: string;
  toolTrace: AgentToolTraceEntry[];
  toolsDegraded?: boolean;
  compacted?: boolean;
  compactedSummary?: string;
  compactedCount?: number;
  isDemo?: boolean;
  subject?: SubjectType;
}
