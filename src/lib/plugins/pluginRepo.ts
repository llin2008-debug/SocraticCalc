import { exportFile, sanitizeExportFilename } from '../../services/fileExport';
import type { ThemePresetDefinition } from '../../types/personalization';
import type {
  DeclarativePlugin,
  DeclarativePluginType,
  GemPlugin,
  PluginValidationResult,
  SymbolPackItemConfig
} from '../../types/plugin';
import { db, type DeclarativePluginRecord } from '../db/database';
import { ensureDexieReady } from '../db/migration';
import {
  deriveAccentHover,
  deriveAccentSoft,
  isValidHexColor
} from '../theme/appearanceStorage';

const PLUGINS_FALLBACK_STORAGE_KEY = 'socraticcalc_declarative_plugins_fallback_v1';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const EXECUTABLE_PATTERN =
  /(<\s*script\b|javascript:|vbscript:|data:text\/html|eval\s*\(|new\s+Function\b|on(?:error|load|click|mouseover)\s*=)/i;

export const BUILTIN_GEM_IDS = {
  SOCRATIC: 'builtin-gem-socratic',
  PROOF_CRITIC: 'builtin-gem-proof-critic',
  EXAM_SPRINT: 'builtin-gem-exam-sprint'
} as const;

export const BUILTIN_GEM_PLUGINS: ReadonlyArray<GemPlugin> = [
  {
    id: BUILTIN_GEM_IDS.SOCRATIC,
    type: 'gem',
    name: '严格苏格拉底导师',
    description: '默认教学策略：三段式紧凑追问，稳步推进当前小步',
    version: '1.0.0',
    author: 'SocraticCalc 官方',
    enabled: true,
    builtin: true,
    updatedAt: '2026-12-18T00:00:00.000Z',
    config: {
      badge: '默认',
      suggestedSubject: 'all',
      strategyPrompt:
        '严格坚持三段式引导：肯定或温和纠偏 → 点出 1 个最关键的数学结构观察点 → 抛出 1 个学生能立刻作答的小问题。每次只推进一小步，绝不越界剧透后续推导或答案。'
    }
  },
  {
    id: BUILTIN_GEM_IDS.PROOF_CRITIC,
    type: 'gem',
    name: '证明题挑刺官',
    description: '专治跳步与漏前提：逐行核查定义、量词、可逆性与定义域边界',
    version: '1.0.0',
    author: 'SocraticCalc 官方',
    enabled: true,
    builtin: true,
    updatedAt: '2026-12-18T00:00:00.000Z',
    config: {
      badge: '严谨',
      suggestedSubject: 'linalg',
      strategyPrompt:
        '扮演严谨的数理证明审稿人，专门挑刺隐含前提与跳步漏洞：1) 凡涉及极限/换元/对数，先追问定义域、连续性、绝对值与符号分支；2) 凡涉及矩阵左乘逆矩阵或特征值，先核验 |A|≠0 可逆前提、迹 tr(A) 与正交性；3) 证明题必须要求学生先写出待证结论的原始定义等式，禁止凭直觉跳步或代写完整证明。'
    }
  },
  {
    id: BUILTIN_GEM_IDS.EXAM_SPRINT,
    type: 'gem',
    name: '考前速通提炼',
    description: '先拆题型 + 三步框架 + 考场坑点，关键变形留空由你补全（严守防剧透）',
    version: '1.0.0',
    author: 'SocraticCalc 官方',
    enabled: true,
    builtin: true,
    updatedAt: '2026-12-18T00:00:00.000Z',
    config: {
      badge: '速通',
      suggestedSubject: 'all',
      strategyPrompt:
        '采用考前高效复盘框架，但绝对不可直接吐出最终答案或完整数值推导：1) 首轮先输出「① 题型归类 → ② 三步解题框架（每步仅写动作名称与公式骨架，具体核心变形/数值/原函数留空） → ③ 1~2 个考场高频易错坑点」；2) 紧接着只追问框架第 1 步的留空处让学生作答，后续逐轮把关直到全部收尾检查通过。'
    }
  }
];

export const PLUGIN_EXAMPLE_JSONS: Record<DeclarativePluginType, string> = {
  gem: JSON.stringify(
    {
      id: 'custom-gem-taylor-coach',
      type: 'gem',
      name: '泰勒展开专项教练',
      description: '专注极限比阶与麦克劳林展开阶数判定（不剧透终答）',
      version: '1.0.0',
      enabled: true,
      config: {
        badge: '专项',
        suggestedSubject: 'calculus',
        strategyPrompt:
          '优先引导学生观察分子分母最低阶无穷小，要求学生自己说出“上下同阶”需要展开到几阶再动笔，严禁代写完整展开计算与最终极限值。'
      }
    },
    null,
    2
  ),
  theme: JSON.stringify(
    {
      id: 'custom-theme-bamboo-ink',
      type: 'theme',
      name: '青竹素笺',
      description: '柔和竹青护眼纸面配深青墨强调色',
      version: '1.0.0',
      enabled: true,
      config: {
        mode: 'light',
        colors: {
          frame: '#e5ece6',
          canvas: '#f7faf7',
          surface: '#edf3ee',
          ink: '#1a241e',
          muted: '#5c6b61',
          accent: '#2f6f55'
        }
      }
    },
    null,
    2
  ),
  'symbol-pack': JSON.stringify(
    {
      id: 'custom-symbols-linalg-matrix',
      type: 'symbol-pack',
      name: '线代矩阵快捷包',
      description: '补充行列式、伴随、转置与 2×2 矩阵模板',
      version: '1.0.0',
      enabled: true,
      config: {
        groupLabel: '线代扩展',
        items: [
          {
            id: 'pmatrix2',
            label: '2×2阵',
            latex: '\\begin{pmatrix}  &  \\\\  &  \\end{pmatrix}',
            title: '2×2 圆括号矩阵',
            slotOffset: 17
          },
          {
            id: 'rank',
            label: 'r(A)',
            latex: 'r()',
            title: '矩阵的秩 r()',
            slotOffset: 2
          },
          {
            id: 'transpose',
            label: 'Aᵀ',
            latex: '^{T}',
            title: '矩阵转置 ^{T}'
          },
          {
            id: 'inv',
            label: 'A⁻¹',
            latex: '^{-1}',
            title: '逆矩阵 ^{-1}'
          }
        ]
      }
    },
    null,
    2
  )
};

function containsExecutableOrUnsafePayload(value: unknown, depth = 0): boolean {
  if (depth > 8) return true;
  if (typeof value === 'string') {
    return EXECUTABLE_PATTERN.test(value);
  }
  if (Array.isArray(value)) {
    return value.some((item) => containsExecutableOrUnsafePayload(item, depth + 1));
  }
  if (value && typeof value === 'object') {
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(key)) return true;
      if (containsExecutableOrUnsafePayload(val, depth + 1)) return true;
    }
  }
  return false;
}

function sanitizePluginId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,63}$/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function sanitizeTextField(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return Array.from(raw.trim()).slice(0, maxLen).join('');
}

export function validateDeclarativePlugin(raw: unknown): PluginValidationResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '插件 JSON 根节点必须是对象。' };
  }

  if (containsExecutableOrUnsafePayload(raw)) {
    return {
      ok: false,
      error: '安全校验拦截：声明式插件仅允许纯 JSON 静态数据，严禁包含脚本或可执行片段。'
    };
  }

  const obj = raw as Record<string, unknown>;
  const id = sanitizePluginId(obj.id);
  if (!id) {
    return {
      ok: false,
      error: '字段 id 无效：需为 2~64 位字母/数字/连字符/下划线组合。'
    };
  }

  const type = obj.type;
  if (type !== 'gem' && type !== 'theme' && type !== 'symbol-pack') {
    return {
      ok: false,
      error: '字段 type 必须是 "gem"、"theme" 或 "symbol-pack" 之一。'
    };
  }

  const name = sanitizeTextField(obj.name, 40);
  if (!name) {
    return { ok: false, error: '字段 name 不能为空。' };
  }

  const description = sanitizeTextField(obj.description, 140) || undefined;
  const version = sanitizeTextField(obj.version, 24) || undefined;
  const author = sanitizeTextField(obj.author, 40) || undefined;
  const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : true;
  const builtin = obj.builtin === true ? true : undefined;
  const updatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
      ? obj.updatedAt.trim()
      : new Date().toISOString();

  if (!obj.config || typeof obj.config !== 'object' || Array.isArray(obj.config)) {
    return { ok: false, error: '缺少有效的 config 对象字段。' };
  }
  const cfg = obj.config as Record<string, unknown>;

  if (type === 'gem') {
    const strategyPrompt = sanitizeTextField(cfg.strategyPrompt, 1200);
    if (!strategyPrompt) {
      return {
        ok: false,
        error: 'Gem 插件的 config.strategyPrompt 不能为空。'
      };
    }
    const badge = sanitizeTextField(cfg.badge, 12) || undefined;
    const suggestedSubject =
      cfg.suggestedSubject === 'calculus' ||
      cfg.suggestedSubject === 'linalg' ||
      cfg.suggestedSubject === 'all'
        ? cfg.suggestedSubject
        : undefined;
    const boundRagDocIds = Array.isArray(cfg.boundRagDocIds)
      ? cfg.boundRagDocIds
          .filter((d): d is string => typeof d === 'string' && d.trim().length > 0)
          .map((d) => d.trim())
          .slice(0, 20)
      : undefined;

    return {
      ok: true,
      plugin: {
        id,
        type: 'gem',
        name,
        description,
        version,
        author,
        enabled,
        builtin,
        updatedAt,
        config: {
          strategyPrompt,
          badge,
          suggestedSubject,
          boundRagDocIds:
            boundRagDocIds && boundRagDocIds.length > 0
              ? boundRagDocIds
              : undefined
        }
      }
    };
  }

  if (type === 'theme') {
    const mode = cfg.mode === 'dark' ? 'dark' : cfg.mode === 'light' ? 'light' : null;
    if (!mode) {
      return {
        ok: false,
        error: 'Theme 插件的 config.mode 必须是 "light" 或 "dark"。'
      };
    }
    const rawColors = cfg.colors;
    if (!rawColors || typeof rawColors !== 'object' || Array.isArray(rawColors)) {
      return { ok: false, error: 'Theme 插件缺少 config.colors 对象。' };
    }
    const c = rawColors as Record<string, unknown>;
    const requiredKeys = ['frame', 'canvas', 'surface', 'ink', 'muted', 'accent'] as const;
    for (const k of requiredKeys) {
      if (!isValidHexColor(c[k])) {
        return {
          ok: false,
          error: `Theme 插件颜色 config.colors.${k} 必须是标准 6 位十六进制色值（如 #efebe2）。`
        };
      }
    }
    const frame = String(c.frame).trim().toLowerCase();
    const canvas = String(c.canvas).trim().toLowerCase();
    const surface = String(c.surface).trim().toLowerCase();
    const ink = String(c.ink).trim().toLowerCase();
    const muted = String(c.muted).trim().toLowerCase();
    const accent = String(c.accent).trim().toLowerCase();
    const accentHover = isValidHexColor(c.accentHover)
      ? String(c.accentHover).trim().toLowerCase()
      : deriveAccentHover(accent, mode === 'dark');
    const accentSoft = isValidHexColor(c.accentSoft)
      ? String(c.accentSoft).trim().toLowerCase()
      : deriveAccentSoft(accent, canvas, mode === 'dark');

    return {
      ok: true,
      plugin: {
        id,
        type: 'theme',
        name,
        description,
        version,
        author,
        enabled,
        builtin,
        updatedAt,
        config: {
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
        }
      }
    };
  }

  // symbol-pack
  const groupLabel = sanitizeTextField(cfg.groupLabel, 24) || name;
  if (!Array.isArray(cfg.items) || cfg.items.length === 0) {
    return {
      ok: false,
      error: 'Symbol-Pack 插件的 config.items 必须是非空数组。'
    };
  }

  const items: SymbolPackItemConfig[] = [];
  for (let idx = 0; idx < Math.min(cfg.items.length, 30); idx += 1) {
    const rawItem = cfg.items[idx];
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      return {
        ok: false,
        error: `Symbol-Pack 第 ${idx + 1} 项必须是对象。`
      };
    }
    const itemObj = rawItem as Record<string, unknown>;
    const itemId =
      sanitizePluginId(itemObj.id) ?? `${id}_item_${idx + 1}`;
    const label = sanitizeTextField(itemObj.label, 16);
    const latex = sanitizeTextField(itemObj.latex, 160);
    if (!label || !latex) {
      return {
        ok: false,
        error: `Symbol-Pack 第 ${idx + 1} 项缺少有效的 label 或 latex 字段。`
      };
    }
    const slotOffset =
      typeof itemObj.slotOffset === 'number' &&
      Number.isInteger(itemObj.slotOffset) &&
      itemObj.slotOffset >= 0 &&
      itemObj.slotOffset <= latex.length
        ? itemObj.slotOffset
        : undefined;
    const secondSlotOffset =
      typeof itemObj.secondSlotOffset === 'number' &&
      Number.isInteger(itemObj.secondSlotOffset) &&
      itemObj.secondSlotOffset >= 0 &&
      itemObj.secondSlotOffset <= latex.length
        ? itemObj.secondSlotOffset
        : undefined;

    items.push({
      id: itemId,
      label,
      latex,
      title: sanitizeTextField(itemObj.title, 60) || latex,
      slotOffset,
      secondSlotOffset
    });
  }

  return {
    ok: true,
    plugin: {
      id,
      type: 'symbol-pack',
      name,
      description,
      version,
      author,
      enabled,
      builtin,
      updatedAt,
      config: {
        groupLabel,
        items
      }
    }
  };
}

function toRecord(plugin: DeclarativePlugin): DeclarativePluginRecord {
  return {
    id: plugin.id,
    type: plugin.type,
    name: plugin.name,
    enabled: plugin.enabled,
    config: {
      description: plugin.description,
      version: plugin.version,
      author: plugin.author,
      builtin: plugin.builtin,
      payload: plugin.config
    },
    updatedAt: plugin.updatedAt
  };
}

function fromRecord(record: unknown): DeclarativePlugin | null {
  if (!record || typeof record !== 'object') return null;
  const r = record as Record<string, unknown>;
  const rawConfig =
    r.config && typeof r.config === 'object'
      ? (r.config as Record<string, unknown>)
      : {};
  const payloadConfig =
    rawConfig.payload && typeof rawConfig.payload === 'object'
      ? rawConfig.payload
      : r.config;

  const candidate = {
    id: r.id,
    type: r.type,
    name: r.name,
    enabled: typeof r.enabled === 'boolean' ? r.enabled : true,
    description: rawConfig.description,
    version: rawConfig.version,
    author: rawConfig.author,
    builtin: rawConfig.builtin,
    updatedAt: r.updatedAt,
    config: payloadConfig
  };
  const checked = validateDeclarativePlugin(candidate);
  return checked.ok ? checked.plugin : null;
}

function readFallbackPlugins(): DeclarativePlugin[] {
  if (typeof window === 'undefined') return [...BUILTIN_GEM_PLUGINS];
  try {
    const raw = window.localStorage.getItem(PLUGINS_FALLBACK_STORAGE_KEY);
    if (!raw) return [...BUILTIN_GEM_PLUGINS];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [...BUILTIN_GEM_PLUGINS];
    const valid = parsed
      .map((item) => validateDeclarativePlugin(item))
      .filter((res): res is { ok: true; plugin: DeclarativePlugin } => res.ok)
      .map((res) => res.plugin);
    return mergeBuiltins(valid);
  } catch {
    return [...BUILTIN_GEM_PLUGINS];
  }
}

function writeFallbackPlugins(plugins: DeclarativePlugin[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      PLUGINS_FALLBACK_STORAGE_KEY,
      JSON.stringify(plugins)
    );
  } catch {
    // 忽略局部存储异常
  }
}

function mergeBuiltins(existing: DeclarativePlugin[]): DeclarativePlugin[] {
  const byId = new Map<string, DeclarativePlugin>();
  for (const builtin of BUILTIN_GEM_PLUGINS) {
    byId.set(builtin.id, builtin);
  }
  for (const item of existing) {
    const builtinMatch = BUILTIN_GEM_PLUGINS.find((b) => b.id === item.id);
    if (builtinMatch) {
      byId.set(item.id, {
        ...builtinMatch,
        enabled: item.enabled,
        updatedAt: item.updatedAt
      });
    } else {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values());
}

/**
 * 确保 3 套内置 Gem 预置插件写入本地仓储
 */
export async function ensureBuiltinPlugins(): Promise<DeclarativePlugin[]> {
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    const merged = mergeBuiltins(readFallbackPlugins());
    writeFallbackPlugins(merged);
    return merged;
  }

  const rows = await db.declarativePlugins.toArray();
  const parsed = rows
    .map(fromRecord)
    .filter((p): p is DeclarativePlugin => p !== null);

  const existingIds = new Set(parsed.map((p) => p.id));
  const missingBuiltins = BUILTIN_GEM_PLUGINS.filter(
    (b) => !existingIds.has(b.id)
  );
  if (missingBuiltins.length > 0) {
    await db.declarativePlugins.bulkPut(missingBuiltins.map(toRecord));
  }

  return mergeBuiltins(parsed);
}

/**
 * 列出全部声明式插件（查询布尔字段始终使用 .toArray() + JS filter）
 */
export async function listDeclarativePlugins(): Promise<DeclarativePlugin[]> {
  return ensureBuiltinPlugins();
}

export async function listEnabledPluginsByType<T extends DeclarativePluginType>(
  type: T
): Promise<Array<Extract<DeclarativePlugin, { type: T }>>> {
  const all = await listDeclarativePlugins();
  return all.filter(
    (p): p is Extract<DeclarativePlugin, { type: T }> =>
      p.enabled && p.type === type
  );
}

export async function saveDeclarativePlugin(
  plugin: DeclarativePlugin
): Promise<DeclarativePlugin> {
  const validated = validateDeclarativePlugin({
    ...plugin,
    updatedAt: new Date().toISOString()
  });
  if (!validated.ok) {
    throw new Error(validated.error);
  }
  const saved = validated.plugin;

  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    const list = readFallbackPlugins().filter((p) => p.id !== saved.id);
    list.push(saved);
    writeFallbackPlugins(list);
    return saved;
  }

  await db.declarativePlugins.put(toRecord(saved));
  return saved;
}

export async function toggleDeclarativePlugin(
  id: string,
  enabled: boolean
): Promise<DeclarativePlugin[]> {
  const all = await listDeclarativePlugins();
  const target = all.find((p) => p.id === id);
  if (!target) return all;
  await saveDeclarativePlugin({ ...target, enabled });
  return listDeclarativePlugins();
}

export async function deleteDeclarativePlugin(
  id: string
): Promise<DeclarativePlugin[]> {
  const all = await listDeclarativePlugins();
  const target = all.find((p) => p.id === id);
  if (!target || target.builtin) {
    return all;
  }

  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    const next = all.filter((p) => p.id !== id);
    writeFallbackPlugins(next);
    return next;
  }

  await db.declarativePlugins.delete(id);
  return listDeclarativePlugins();
}

export async function duplicatePluginAsCustom(
  source: DeclarativePlugin,
  overrides?: {
    name?: string;
    description?: string;
    strategyPrompt?: string;
    boundRagDocIds?: string[];
  }
): Promise<DeclarativePlugin> {
  const suffix = Math.random().toString(36).slice(2, 6);
  const customId = `custom-${source.type}-${Date.now().toString(36)}-${suffix}`;
  const baseName = overrides?.name?.trim() || `${source.name}（自定义）`;

  if (source.type === 'gem') {
    const cloned: GemPlugin = {
      ...source,
      id: customId,
      name: baseName,
      description:
        overrides?.description?.trim() ?? source.description,
      builtin: false,
      enabled: true,
      updatedAt: new Date().toISOString(),
      config: {
        ...source.config,
        badge: '自定',
        strategyPrompt:
          overrides?.strategyPrompt?.trim() || source.config.strategyPrompt,
        boundRagDocIds:
          overrides?.boundRagDocIds ?? source.config.boundRagDocIds
      }
    };
    return saveDeclarativePlugin(cloned);
  }

  const cloned: DeclarativePlugin = {
    ...source,
    id: customId,
    name: baseName,
    description: overrides?.description?.trim() ?? source.description,
    builtin: false,
    enabled: true,
    updatedAt: new Date().toISOString()
  };
  return saveDeclarativePlugin(cloned);
}

const DEFAULT_MAX_PLUGIN_JSON_BYTES = 128 * 1024;

export interface ImportPluginOptions {
  maxBytes?: number;
}

/**
 * 声明式插件导入统一安全校验口（手动导入与 Agent install_declarative_plugin 共用）：
 * 1. 按 UTF-8 字节数校验 maxBytes（轻量 32 KB / 标准 128 KB）
 * 2. 拦截 builtin: true 声明
 * 3. 通过 validateDeclarativePlugin() Schema 与脚本注入/原型污染拦截
 * 4. 拦截 builtin- 前缀 ID，并强制置 builtin: undefined
 */
export function validateImportableDeclarativePluginJson(
  rawText: string,
  options: ImportPluginOptions = {}
): PluginValidationResult {
  const maxBytes =
    typeof options.maxBytes === 'number' && options.maxBytes > 0
      ? options.maxBytes
      : DEFAULT_MAX_PLUGIN_JSON_BYTES;

  const byteLength = new TextEncoder().encode(rawText).byteLength;
  if (byteLength > maxBytes) {
    const limitKb = Math.round(maxBytes / 1024);
    const actualKb = (byteLength / 1024).toFixed(1);
    return {
      ok: false,
      error: `插件 JSON 体积超出当前配额档位上限（${actualKb} KB > ${limitKb} KB），请精简后重试。`
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      error: 'JSON 语法解析失败，请检查括号、引号与逗号格式。'
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: '插件 JSON 根节点必须是对象。' };
  }

  if ((parsed as Record<string, unknown>).builtin === true) {
    return {
      ok: false,
      error: '安全校验拦截：禁止导入声明 builtin: true 的伪造内置插件。'
    };
  }

  const validation = validateDeclarativePlugin(parsed);
  if (!validation.ok) {
    return validation;
  }

  if (
    validation.plugin.id.toLowerCase().startsWith('builtin-') ||
    BUILTIN_GEM_PLUGINS.some((b) => b.id === validation.plugin.id)
  ) {
    return {
      ok: false,
      error: `安全校验拦截：插件 ID "${validation.plugin.id}" 使用了保留前缀 builtin- 或与内置预设冲突，请更换为自定义 ID。`
    };
  }

  return {
    ok: true,
    plugin: {
      ...validation.plugin,
      builtin: undefined
    }
  };
}

export async function importDeclarativePluginJson(
  rawText: string,
  options: ImportPluginOptions = {}
): Promise<PluginValidationResult> {
  const validation = validateImportableDeclarativePluginJson(rawText, options);
  if (!validation.ok) {
    return validation;
  }

  const saved = await saveDeclarativePlugin({
    ...validation.plugin,
    builtin: undefined
  });
  return { ok: true, plugin: saved };
}

export async function exportDeclarativePluginJson(
  plugin: DeclarativePlugin
): Promise<void> {
  const { builtin: _ignored, ...exportable } = plugin;
  const fileName = sanitizeExportFilename(`plugin-${plugin.id}`, '.json');
  await exportFile({
    content: JSON.stringify(exportable, null, 2),
    fileName,
    mimeType: 'application/json;charset=utf-8',
    shareTitle: `SocraticCalc 插件：${plugin.name}`
  });
}

export function themePluginToPresetDefinition(
  plugin: DeclarativePlugin
): ThemePresetDefinition | null {
  if (plugin.type !== 'theme') return null;
  const c = plugin.config.colors;
  return {
    id: plugin.id,
    name: plugin.name,
    description: plugin.description || '自定义主题插件',
    mode: plugin.config.mode,
    isCustomPlugin: true,
    colors: {
      frame: c.frame,
      canvas: c.canvas,
      surface: c.surface,
      ink: c.ink,
      muted: c.muted,
      accent: c.accent,
      accentHover:
        c.accentHover ?? deriveAccentHover(c.accent, plugin.config.mode === 'dark'),
      accentSoft:
        c.accentSoft ??
        deriveAccentSoft(c.accent, c.canvas, plugin.config.mode === 'dark')
    }
  };
}
