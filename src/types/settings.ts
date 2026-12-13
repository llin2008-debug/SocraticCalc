/**
 * 共享冻结契约 — 引导语气与模型配置类型
 * 注意：修改前需双人协商确认（见 AGENTS.md 第 2 节）
 */

/** 四种预设苏格拉底引导语气 */
export type TutorTonePreset = 'encouraging' | 'rigorous' | 'concise' | 'casual';

/** 语气配置（customNote 限 30 字以内，绝不可覆盖防剧透铁律） */
export interface TutorToneConfig {
  preset: TutorTonePreset;
  customNote: string;
}

/** OpenAI 兼容模型与免 Key 演示模式配置（仅存本地浏览器） */
export interface ModelConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  demoMode: boolean;
}

/** 应用全局设置 */
export interface AppSettings {
  modelConfig: ModelConfig;
  toneConfig: TutorToneConfig;
  enableRag: boolean;
}
