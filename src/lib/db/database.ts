import Dexie, { type Table } from 'dexie';
import type { ChatSession } from '../../components/chat/chatStorage';
import type { MistakeItem } from '../../types/mistake';
import type { ExamDocument } from '../../types/rag';

export const DB_NAME = 'SocraticCalcDB';
export const SCHEMA_VERSION = 1;

export interface SessionRecord extends ChatSession {
  examSetId?: string;
  questionId?: string;
}

export interface AssetRecord {
  id: string;
  sessionId?: string;
  questionId?: string;
  mimeType: string;
  size: number;
  width?: number;
  height?: number;
  blob: Blob;
  createdAt: string;
}

export interface ExamSetRecord {
  id: string;
  course: string;
  title: string;
  sourceFile?: string;
  createdAt: string;
  updatedAt: string;
}

export interface QuestionRecord {
  id: string;
  examSetId: string;
  order: number;
  status: 'todo' | 'in_progress' | 'done';
  sessionId?: string;
  prompt: string;
  updatedAt: string;
}

export interface RagDocRecord extends ExamDocument {
  updatedAt: string;
}

export interface MemoryRecord {
  id: string;
  kind: string;
  content: string;
  tags?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface DeclarativePluginRecord {
  id: string;
  type: string;
  name: string;
  enabled: boolean;
  config?: Record<string, unknown>;
  updatedAt: string;
}

export interface PluginDataRecord {
  pluginId: string;
  key: string;
  value: unknown;
  updatedAt: string;
}

/**
 * SocraticCalc IndexedDB 数据库底座（Dexie.js）
 * 注意：IndexedDB 不支持将 boolean 作为索引查询键，过滤 enabled / mastered 等布尔字段请使用 .toArray() + JS filter。
 */
export class SocraticCalcDB extends Dexie {
  sessions!: Table<SessionRecord, string>;
  assets!: Table<AssetRecord, string>;
  examSets!: Table<ExamSetRecord, string>;
  questions!: Table<QuestionRecord, string>;
  ragDocs!: Table<RagDocRecord, string>;
  mistakes!: Table<MistakeItem, string>;
  memories!: Table<MemoryRecord, string>;
  declarativePlugins!: Table<DeclarativePluginRecord, string>;
  pluginData!: Table<PluginDataRecord, [string, string]>;

  constructor() {
    super(DB_NAME);
    this.version(SCHEMA_VERSION).stores({
      sessions: 'id, updatedAt, examSetId, questionId',
      assets: 'id, sessionId, questionId, mimeType, createdAt',
      examSets: 'id, course, updatedAt',
      questions: 'id, examSetId, order, status, sessionId',
      ragDocs: 'id, enabled, updatedAt',
      mistakes: 'id, createdAt, mastered',
      memories: 'id, updatedAt',
      declarativePlugins: 'id, type, enabled, updatedAt',
      pluginData: '[pluginId+key], pluginId, updatedAt'
    });
  }
}

export const db = new SocraticCalcDB();
