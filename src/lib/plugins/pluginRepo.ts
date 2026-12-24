import { exportFile, sanitizeExportFilename } from '../../services/fileExport';
import type { MathSymbolGroup } from '../../components/chat/MathSymbolBar';
import type { ThemePresetDefinition } from '../../types/personalization';
import type {
  ActiveQuickCommand,
  BundlePlugin,
  BundlePluginConfig,
  BundleWidgetRefStatus,
  DeclarativePlugin,
  DeclarativePluginType,
  GemPlugin,
  GemPluginConfig,
  PluginValidationResult,
  SkillPlugin,
  SkillPluginConfig,
  SymbolPackItemConfig,
  SymbolPackPlugin,
  SymbolPackPluginConfig,
  ThemePluginConfig,
  WidgetPlugin
} from '../../types/plugin';
import { db, type DeclarativePluginRecord } from '../db/database';
import { ensureDexieReady } from '../db/migration';
import { tokenizeForRag } from '../rag/chunker';
import { AI_MAX_WIDGET_JSON_BYTES } from '../search/searchConfigStorage';
import {
  deriveAccentHover,
  deriveAccentSoft,
  isValidHexColor
} from '../theme/appearanceStorage';

const PLUGINS_FALLBACK_STORAGE_KEY = 'socraticcalc_declarative_plugins_fallback_v1';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const EXECUTABLE_PATTERN =
  /(<\s*script\b|javascript:|vbscript:|data:text\/html|eval\s*\(|new\s+Function\b|on(?:error|load|click|mouseover)\s*=)/i;
const FULL_HTML_DOC_PATTERN = /<!doctype\b|<\s*\/?\s*(?:html|head|body)\b/i;
const SCRIPT_TAG_PATTERN = /<\s*\/?\s*script\b/i;
const META_REFRESH_PATTERN =
  /<\s*meta\b[^>]*http-equiv\s*=\s*['"]?\s*refresh\b/i;
const BASE_TAG_PATTERN = /<\s*base\b/i;

export const MAX_WIDGET_DEFAULT_PROPS_BYTES = 2048;
export const MAX_BUNDLE_QUICK_COMMANDS = 6;
export const MAX_BUNDLE_QUICK_COMMAND_CHARS = 120;
export const MAX_GLOBAL_QUICK_COMMANDS = 8;
export const MAX_BUNDLE_WIDGET_IDS = 6;

const DEFAULT_MAX_PLUGIN_JSON_BYTES = 128 * 1024;
const DEFAULT_MAX_WIDGET_JSON_BYTES = 256 * 1024;

export const BUILTIN_GEM_IDS = {
  SOCRATIC: 'builtin-gem-socratic',
  PROOF_CRITIC: 'builtin-gem-proof-critic',
  EXAM_SPRINT: 'builtin-gem-exam-sprint'
} as const;

export function isFastTrackGemId(id?: string | null): boolean {
  return id === BUILTIN_GEM_IDS.EXAM_SPRINT;
}

export const RETIRED_BUILTIN_WIDGET_IDS = new Set<string>([
  'builtin-widget-matrix-rref'
]);

export const BUILTIN_WIDGET_IDS = {
  FUNCTION_PLOT: 'builtin-widget-function-plot'
} as const;

export const BUILTIN_SKILL_IDS = {
  MATH_CANVAS: 'builtin-skill-math-canvas'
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
        '仅当用户提交具体求解/证明题目或步骤时，严格坚持三段式引导：肯定或温和纠偏 → 点出 1 个最关键的数学结构观察点 → 抛出 1 个学生能立刻作答的小问题，每次只推进一小步，绝不越界剧透后续推导或答案。若用户在询问纯概念、定理对比或请求可视化演示，服从直接讲透原则，自然收尾，不强行追问。'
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
        '仅当用户提交具体求解/证明过程时，扮演严谨的数理证明审稿人挑刺隐含前提与跳步漏洞：1) 凡涉及极限/换元/对数，先追问定义域、连续性、绝对值与符号分支；2) 凡涉及矩阵左乘逆矩阵或特征值，先核验 |A|≠0 可逆前提、迹 tr(A) 与正交性；3) 证明题必须要求学生先写出待证结论的原始定义等式，禁止凭直觉跳步或代写完整证明。若用户在询问纯概念、定理对比或请求可视化演示，服从直接讲透原则，自然收尾，不强行追问。'
    }
  },
  {
    id: BUILTIN_GEM_IDS.EXAM_SPRINT,
    type: 'gem',
    name: '题型速通讲师',
    description: '考前快速搞懂一类题型的通用解法：识别特征 + 步骤模板 + 1 道典型母题完整示范 + 高频易错坑',
    version: '2.0.0',
    author: 'SocraticCalc 官方',
    enabled: true,
    builtin: true,
    updatedAt: '2026-12-24T00:00:00.000Z',
    config: {
      badge: '速通',
      suggestedSubject: 'all',
      strategyPrompt:
        '你当前处于「题型速通讲师」模式（定位：考前快速搞懂一类题型的通用解法）。针对题型、方法类提问，不要反复反问，请一次性按「① 题型识别特征 → ② 通用解题步骤模板 → ③ 1 道典型母题完整示范 → ④ 高频易错坑」结构清晰讲透并自然收尾；公式与矩阵严格使用 $...$ 与 $$...$$。'
    }
  }
];

/**
 * 官方内置沙箱组件轻量元信息（严禁在此静态导入 ?raw 源码，源码由 builtinWidgetLoader.ts 懒加载）
 * 注意：builtin-widget-matrix-rref 已于 Phase 5.5 正式下线移除
 */
export const BUILTIN_WIDGET_PLUGINS: ReadonlyArray<WidgetPlugin> = [
  {
    id: BUILTIN_WIDGET_IDS.FUNCTION_PLOT,
    type: 'widget',
    name: '函数图像与极限/切线探索器',
    description: '支持 1~3 条曲线绘制、拖拽平移、缩放与左右邻域逼近观察（零 eval，不直接显示极限结论）',
    version: '1.0.0',
    author: 'SocraticCalc 官方',
    enabled: true,
    builtin: true,
    updatedAt: '2026-12-19T00:00:00.000Z',
    config: {
      html: '',
      css: '',
      js: '',
      builtinKey: 'function-plot',
      badge: '高数沙箱',
      suggestedSubject: 'calculus',
      defaultHeight: 460,
      defaultProps: {
        expressions: ['sin(x)/x'],
        x0: 0,
        xMin: -6,
        xMax: 6
      }
    }
  }
];

export const BUILTIN_SKILL_PLUGINS: ReadonlyArray<SkillPlugin> = [
  {
    id: BUILTIN_SKILL_IDS.MATH_CANVAS,
    type: 'skill',
    name: '数学几何可视化 Skill',
    description: '指导模型在讲解概念对比、几何意义与变换直观时调用 render_canvas_artifact 输出高质量分屏 Canvas 演示',
    version: '1.0.0',
    author: 'SocraticCalc 官方',
    enabled: true,
    builtin: true,
    updatedAt: '2026-12-19T00:00:00.000Z',
    config: {
      badge: '官方 Skill',
      suggestedSubject: 'all',
      triggers: [
        '可视化',
        '几何',
        '变形',
        '正交变换',
        '配方法',
        '二次型',
        '对比',
        '画图',
        '图像',
        '直观',
        'Canvas',
        'canvas',
        '旋转',
        '剪切',
        '特征向量'
      ],
      preferredTools: ['render_canvas_artifact', 'render_interactive_widget'],
      instructions:
        '当用户询问抽象数学概念的几何意义、方法对比（如正交变换法 vs 配方法、导数切线与微分、特征向量方向不变性）或明确希望可视化演示时，优先调用 render_canvas_artifact 生成交互式分屏 Canvas：1) html 仅写 body 片段，严禁 <!doctype>/<html>/<head>/<body>/<base>/<meta refresh>；2) 颜色一律读取宿主 RGB CSS 变量（--color-canvas/--color-surface/--color-ink/--color-muted/--color-accent），并监听 window.SocraticWidget.onThemeChange 实时适配深浅色；3) 使用纯 Canvas 2D 或 SVG，严禁 eval/new Function/外网请求；4) 提供可拖动参数滑块（如进度 t ∈ [0,1]）和「插入公式」按钮（调用 window.SocraticWidget.insertLatex）；5) 若本轮为具体待求题目求解，可视化只展示几何结构，绝不直接泄露天机或最终数值答案；6) 凡生成 2D 函数图像、曲线交点或平面几何坐标系 Canvas，必须内置视图变换状态（scale, offsetX, offsetY），提供紧凑的 +（放大）/ -（缩小）/ 重置视图 按钮，并支持鼠标滚轮缩放与鼠标/触控拖拽平移；保持控件区单行紧凑，确保整个 Canvas 在单屏内完整展示不产生多余滚动条。'
    }
  }
];

export const ALL_BUILTIN_PLUGINS: ReadonlyArray<DeclarativePlugin> = [
  ...BUILTIN_GEM_PLUGINS,
  ...BUILTIN_WIDGET_PLUGINS,
  ...BUILTIN_SKILL_PLUGINS
];

export function isBuiltinWidgetId(id: string): boolean {
  return BUILTIN_WIDGET_PLUGINS.some((w) => w.id === id);
}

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
  ),
  widget: JSON.stringify(
    {
      id: 'custom-widget-angle-slider',
      type: 'widget',
      name: '单位圆三角比小组件',
      description: '拖动角度观察 sin θ 与 cos θ 的几何投影（沙箱隔离演示）',
      version: '1.0.0',
      enabled: true,
      config: {
        badge: '演示沙箱',
        suggestedSubject: 'calculus',
        defaultHeight: 280,
        defaultProps: { angleDeg: 30 },
        html: '<div class="wrap"><div class="row"><label>角度 θ = <strong id="deg">30</strong>°</label><input id="slider" type="range" min="0" max="360" value="30" /></div><svg id="svg" viewBox="-120 -120 240 240" width="180" height="180"><circle cx="0" cy="0" r="88" fill="none" stroke="currentColor" stroke-opacity="0.25" stroke-width="1.5"/><line x1="-105" y1="0" x2="105" y2="0" stroke="currentColor" stroke-opacity="0.2"/><line x1="0" y1="-105" x2="0" y2="105" stroke="currentColor" stroke-opacity="0.2"/><line id="projX" x1="0" y1="0" x2="76" y2="0" stroke="rgb(var(--color-accent))" stroke-width="2.5"/><line id="projY" x1="76" y1="0" x2="76" y2="-44" stroke="#059669" stroke-width="2.5"/><line id="rad" x1="0" y1="0" x2="76" y2="-44" stroke="currentColor" stroke-width="2"/><circle id="pt" cx="76" cy="-44" r="5" fill="rgb(var(--color-accent))"/></svg><div class="info" id="info"></div><button id="insertBtn" type="button">插入当前三角比草稿</button></div>',
        css: '.wrap{font-family:var(--font-reading,system-ui,sans-serif);padding:12px;display:flex;flex-direction:column;align-items:center;gap:8px;color:rgb(var(--color-ink));background:rgb(var(--color-canvas));}.row{width:100%;max-width:300px;display:flex;flex-direction:column;gap:4px;font-size:13px;}input[type=range]{width:100%;accent-color:rgb(var(--color-accent));}.info{font-family:ui-monospace,monospace;font-size:12px;color:rgb(var(--color-muted));}button{border:1px solid rgb(var(--color-accent));background:rgb(var(--color-accent-soft));color:rgb(var(--color-accent));border-radius:10px;padding:6px 12px;font-size:12px;font-weight:600;cursor:pointer;}',
        js: 'var slider=document.getElementById("slider"),degEl=document.getElementById("deg"),infoEl=document.getElementById("info"),projX=document.getElementById("projX"),projY=document.getElementById("projY"),rad=document.getElementById("rad"),pt=document.getElementById("pt");function draw(d){var r=d*Math.PI/180,x=Math.cos(r)*88,y=-Math.sin(r)*88;degEl.textContent=d;projX.setAttribute("x2",x.toFixed(1));projY.setAttribute("x1",x.toFixed(1));projY.setAttribute("x2",x.toFixed(1));projY.setAttribute("y2",y.toFixed(1));rad.setAttribute("x2",x.toFixed(1));rad.setAttribute("y2",y.toFixed(1));pt.setAttribute("cx",x.toFixed(1));pt.setAttribute("cy",y.toFixed(1));infoEl.textContent="cos θ ≈ "+Math.cos(r).toFixed(3)+" | sin θ ≈ "+Math.sin(r).toFixed(3);}slider.addEventListener("input",function(){draw(Number(slider.value));});document.getElementById("insertBtn").addEventListener("click",function(){var d=Number(slider.value),r=d*Math.PI/180;window.SocraticWidget&&window.SocraticWidget.insertLatex("$\\\\theta="+d+"^{\\\\circ},\\\\;\\\\cos\\\\theta\\\\approx "+Math.cos(r).toFixed(3)+",\\\\;\\\\sin\\\\theta\\\\approx "+Math.sin(r).toFixed(3)+"$");});if(window.SocraticWidget){window.SocraticWidget.onInit(function(p){var d=p&&p.props&&typeof p.props.angleDeg==="number"?p.props.angleDeg:30;slider.value=d;draw(d);});}else{draw(30);}'
      }
    },
    null,
    2
  ),
  bundle: JSON.stringify(
    {
      id: 'custom-bundle-calculus-sprint',
      type: 'bundle',
      name: '高数期末冲刺组合包',
      description: '一次打包导师策略、青竹主题、常用符号、快捷指令与函数探索器引用（不自动切换当前主题）',
      version: '1.0.0',
      enabled: true,
      config: {
        gem: {
          badge: '冲刺',
          suggestedSubject: 'calculus',
          strategyPrompt:
            '专注高数期末高频题型（极限、洛必达、泰勒、换元/分部积分）：每轮先帮学生识别题型特征，再抛 1 个关键变形小问题，收尾必查回代、绝对值与积分常数 +C。'
        },
        theme: {
          mode: 'light',
          colors: {
            frame: '#e5ece6',
            canvas: '#f7faf7',
            surface: '#edf3ee',
            ink: '#1a241e',
            muted: '#5c6b61',
            accent: '#2f6f55'
          }
        },
        'symbol-pack': {
          groupLabel: '冲刺扩展',
          items: [
            {
              id: 'taylor-o',
              label: 'o(xⁿ)',
              latex: '+ o(x^{})',
              title: '皮亚诺余项',
              slotOffset: 7
            },
            {
              id: 'eq-sim',
              label: '∼',
              latex: ' \\sim ',
              title: '等价无穷小符号'
            }
          ]
        },
        quickCommands: [
          '帮我梳理本题的起手式特征（别给答案）',
          '检查我刚才的换元回代与边界条件有没有漏'
        ],
        widgetIds: [BUILTIN_WIDGET_IDS.FUNCTION_PLOT]
      }
    },
    null,
    2
  ),
  skill: JSON.stringify(
    {
      id: 'custom-skill-proof-checklist',
      type: 'skill',
      name: '严谨证明自查清单 Skill',
      description: '当用户讨论定理证明或充要条件时，自动注入前提条件与逻辑链核查清单',
      version: '1.0.0',
      enabled: true,
      config: {
        badge: '证明 Skill',
        suggestedSubject: 'all',
        triggers: ['证明', '充要条件', '反例', '量词', '定义起手'],
        preferredTools: ['search_local_exams', 'create_study_doc'],
        instructions:
          '遇到证明题或概念辨析时，引导检查：1) 所有前提假设（连续、可导、可逆、实对称）是否显式使用；2) 充分性与必要性是否双向分开验证；3) 若要反驳命题，优先鼓励构造低阶简单反例。'
      }
    },
    null,
    2
  )
};

/**
 * 原型污染与过深嵌套检查（对所有插件类型与所有字段绝不豁免）
 */
export function containsForbiddenKeysOrDeepNesting(
  value: unknown,
  depth = 0
): boolean {
  if (depth > 8) return true;
  if (!value || typeof value !== 'object') return false;

  if (Array.isArray(value)) {
    return value.some((item) =>
      containsForbiddenKeysOrDeepNesting(item, depth + 1)
    );
  }

  const obj = value as Record<string, unknown>;
  for (const forbidden of FORBIDDEN_KEYS) {
    if (Object.prototype.hasOwnProperty.call(obj, forbidden)) {
      return true;
    }
  }
  for (const [key, val] of Object.entries(obj)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (containsForbiddenKeysOrDeepNesting(val, depth + 1)) return true;
  }
  return false;
}

const WIDGET_EXEMPT_KEYS = new Set(['html', 'css', 'js']);

/**
 * 可执行脚本正则扫描：
 * - 仅当 isWidgetRoot === true 时，对 config.html / config.css / config.js 三个顶层字符串字段豁免；
 * - 其余所有字段（id/name/description/author/version/config.defaultProps 任意嵌套等）全部严扫。
 */
function containsExecutablePayload(
  value: unknown,
  depth = 0,
  isWidgetRoot = false,
  inWidgetConfig = false
): boolean {
  if (depth > 8) return true;
  if (typeof value === 'string') {
    return EXECUTABLE_PATTERN.test(value);
  }
  if (Array.isArray(value)) {
    return value.some((item) =>
      containsExecutablePayload(item, depth + 1, false, false)
    );
  }
  if (value && typeof value === 'object') {
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(key)) return true;
      if (inWidgetConfig && WIDGET_EXEMPT_KEYS.has(key) && typeof val === 'string') {
        continue;
      }
      const nextInWidgetConfig = isWidgetRoot && key === 'config';
      if (
        containsExecutablePayload(val, depth + 1, false, nextInWidgetConfig)
      ) {
        return true;
      }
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

function validateGemConfig(
  cfg: Record<string, unknown>
): { ok: true; config: GemPluginConfig } | { ok: false; error: string } {
  const strategyPrompt = sanitizeTextField(cfg.strategyPrompt, 1200);
  if (!strategyPrompt) {
    return {
      ok: false,
      error: 'Gem 配置的 strategyPrompt 不能为空。'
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
    config: {
      strategyPrompt,
      badge,
      suggestedSubject,
      boundRagDocIds:
        boundRagDocIds && boundRagDocIds.length > 0
          ? boundRagDocIds
          : undefined
    }
  };
}

function validateThemeConfig(
  cfg: Record<string, unknown>
): { ok: true; config: ThemePluginConfig } | { ok: false; error: string } {
  const mode =
    cfg.mode === 'dark' ? 'dark' : cfg.mode === 'light' ? 'light' : null;
  if (!mode) {
    return {
      ok: false,
      error: 'Theme 配置的 mode 必须是 "light" 或 "dark"。'
    };
  }
  const rawColors = cfg.colors;
  if (!rawColors || typeof rawColors !== 'object' || Array.isArray(rawColors)) {
    return { ok: false, error: 'Theme 配置缺少 colors 对象。' };
  }
  const c = rawColors as Record<string, unknown>;
  const requiredKeys = [
    'frame',
    'canvas',
    'surface',
    'ink',
    'muted',
    'accent'
  ] as const;
  for (const k of requiredKeys) {
    if (!isValidHexColor(c[k])) {
      return {
        ok: false,
        error: `Theme 配置颜色 colors.${k} 必须是标准 6 位十六进制色值（如 #efebe2）。`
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
  };
}

function validateSymbolPackConfig(
  cfg: Record<string, unknown>,
  ownerId: string,
  fallbackGroupLabel: string
): { ok: true; config: SymbolPackPluginConfig } | { ok: false; error: string } {
  const groupLabel = sanitizeTextField(cfg.groupLabel, 24) || fallbackGroupLabel;
  if (!Array.isArray(cfg.items) || cfg.items.length === 0) {
    return {
      ok: false,
      error: 'Symbol-Pack 配置的 items 必须是非空数组。'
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
    const itemId = sanitizePluginId(itemObj.id) ?? `${ownerId}_item_${idx + 1}`;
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
    config: {
      groupLabel,
      items
    }
  };
}

export function validateWidgetHtmlFragment(
  html: string
): { ok: true } | { ok: false; error: string } {
  if (SCRIPT_TAG_PATTERN.test(html)) {
    return {
      ok: false,
      error:
        '安全校验拦截：widget.config.html 禁止包含 <script> 标签，请将脚本逻辑写入 config.js。'
    };
  }
  if (FULL_HTML_DOC_PATTERN.test(html)) {
    return {
      ok: false,
      error:
        '安全校验拦截：widget.config.html 仅允许 body 片段，严禁包含 <!doctype>、<html>、<head> 或 <body> 等完整文档标签。'
    };
  }
  if (META_REFRESH_PATTERN.test(html)) {
    return {
      ok: false,
      error:
        '安全校验拦截：widget.config.html 禁止包含 <meta http-equiv="refresh"> 标签。'
    };
  }
  if (BASE_TAG_PATTERN.test(html)) {
    return {
      ok: false,
      error: '安全校验拦截：widget.config.html 禁止包含 <base> 标签。'
    };
  }
  return { ok: true };
}

function validateSkillConfig(
  cfg: Record<string, unknown>
): { ok: true; config: SkillPluginConfig } | { ok: false; error: string } {
  const instructions = sanitizeTextField(cfg.instructions, 2000);
  if (!instructions) {
    return { ok: false, error: 'Skill 配置的 instructions 不能为空。' };
  }
  const triggers = Array.isArray(cfg.triggers)
    ? cfg.triggers
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim().slice(0, 24))
        .slice(0, 20)
    : [];
  const preferredTools = Array.isArray(cfg.preferredTools)
    ? cfg.preferredTools
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim().slice(0, 48))
        .slice(0, 10)
    : undefined;
  const badge = sanitizeTextField(cfg.badge, 16) || undefined;
  const suggestedSubject =
    cfg.suggestedSubject === 'calculus' ||
    cfg.suggestedSubject === 'linalg' ||
    cfg.suggestedSubject === 'all'
      ? cfg.suggestedSubject
      : undefined;

  return {
    ok: true,
    config: {
      triggers,
      instructions,
      preferredTools:
        preferredTools && preferredTools.length > 0 ? preferredTools : undefined,
      badge,
      suggestedSubject
    }
  };
}

export function validateDeclarativePlugin(raw: unknown): PluginValidationResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '插件 JSON 根节点必须是对象。' };
  }

  if (containsForbiddenKeysOrDeepNesting(raw)) {
    return {
      ok: false,
      error:
        '安全校验拦截：检测到原型污染保留键（__proto__ / constructor / prototype）或嵌套层级过深。'
    };
  }

  const obj = raw as Record<string, unknown>;
  const type = obj.type;
  if (
    type !== 'gem' &&
    type !== 'theme' &&
    type !== 'symbol-pack' &&
    type !== 'widget' &&
    type !== 'bundle' &&
    type !== 'skill'
  ) {
    return {
      ok: false,
      error:
        '字段 type 必须是 "gem"、"theme"、"symbol-pack"、"widget"、"bundle" 或 "skill" 之一。'
    };
  }

  if (containsExecutablePayload(raw, 0, type === 'widget', false)) {
    return {
      ok: false,
      error:
        type === 'widget'
          ? '安全校验拦截：widget 仅豁免 config.html / config.css / config.js 三个字段，其余字段严禁包含脚本或可执行片段。'
          : '安全校验拦截：声明式插件仅允许纯 JSON 静态数据，严禁包含脚本或可执行片段。'
    };
  }

  const id = sanitizePluginId(obj.id);
  if (!id) {
    return {
      ok: false,
      error: '字段 id 无效：需为 2~64 位字母/数字/连字符/下划线组合。'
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

  const rawCfg =
    obj.config && typeof obj.config === 'object' && !Array.isArray(obj.config)
      ? (obj.config as Record<string, unknown>)
      : type === 'skill' && typeof obj.instructions === 'string'
        ? {
            triggers: obj.triggers,
            instructions: obj.instructions,
            preferredTools: obj.preferredTools,
            badge: obj.badge,
            suggestedSubject: obj.suggestedSubject
          }
        : null;
  if (!rawCfg) {
    return { ok: false, error: '缺少有效的 config 对象字段。' };
  }
  const cfg = rawCfg;

  if (type === 'gem') {
    const validated = validateGemConfig(cfg);
    if (!validated.ok) return validated;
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
        config: validated.config
      }
    };
  }

  if (type === 'theme') {
    const validated = validateThemeConfig(cfg);
    if (!validated.ok) return validated;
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
        config: validated.config
      }
    };
  }

  if (type === 'symbol-pack') {
    const validated = validateSymbolPackConfig(cfg, id, name);
    if (!validated.ok) return validated;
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
        config: validated.config
      }
    };
  }

  if (type === 'widget') {
    const isBuiltinWidget = builtin === true && isBuiltinWidgetId(id);
    const html = typeof cfg.html === 'string' ? cfg.html : '';
    const css = typeof cfg.css === 'string' ? cfg.css : '';
    const js = typeof cfg.js === 'string' ? cfg.js : '';

    if (cfg.css !== undefined && typeof cfg.css !== 'string') {
      return { ok: false, error: 'widget.config.css 必须是字符串。' };
    }
    if (cfg.js !== undefined && typeof cfg.js !== 'string') {
      return { ok: false, error: 'widget.config.js 必须是字符串。' };
    }

    if (!isBuiltinWidget) {
      if (!html.trim()) {
        return {
          ok: false,
          error: 'Widget 插件的 config.html 不能为空（需提供 HTML body 片段）。'
        };
      }
      const htmlCheck = validateWidgetHtmlFragment(html);
      if (!htmlCheck.ok) return htmlCheck;
    }

    let defaultProps: Record<string, unknown> | undefined;
    if (cfg.defaultProps !== undefined) {
      if (
        !cfg.defaultProps ||
        typeof cfg.defaultProps !== 'object' ||
        Array.isArray(cfg.defaultProps)
      ) {
        return { ok: false, error: 'widget.config.defaultProps 必须是对象。' };
      }
      const propsBytes = new TextEncoder().encode(
        JSON.stringify(cfg.defaultProps)
      ).byteLength;
      if (propsBytes > MAX_WIDGET_DEFAULT_PROPS_BYTES) {
        return {
          ok: false,
          error: `widget.config.defaultProps 体积超出上限（${propsBytes} > ${MAX_WIDGET_DEFAULT_PROPS_BYTES} 字节）。`
        };
      }
      defaultProps = cfg.defaultProps as Record<string, unknown>;
    }

    const defaultHeight =
      typeof cfg.defaultHeight === 'number' &&
      Number.isFinite(cfg.defaultHeight)
        ? Math.max(160, Math.min(680, Math.round(cfg.defaultHeight)))
        : undefined;
    const badge = sanitizeTextField(cfg.badge, 16) || undefined;
    const suggestedSubject =
      cfg.suggestedSubject === 'calculus' ||
      cfg.suggestedSubject === 'linalg' ||
      cfg.suggestedSubject === 'all'
        ? cfg.suggestedSubject
        : undefined;
    const builtinKey =
      isBuiltinWidget && cfg.builtinKey === 'function-plot'
        ? cfg.builtinKey
        : undefined;

    return {
      ok: true,
      plugin: {
        id,
        type: 'widget',
        name,
        description,
        version,
        author,
        enabled,
        builtin,
        updatedAt,
        config: {
          html,
          css,
          js,
          defaultProps,
          defaultHeight,
          badge,
          suggestedSubject,
          builtinKey
        }
      }
    };
  }

  if (type === 'skill') {
    const validated = validateSkillConfig(cfg);
    if (!validated.ok) return validated;
    return {
      ok: true,
      plugin: {
        id,
        type: 'skill',
        name,
        description,
        version,
        author,
        enabled,
        builtin,
        updatedAt,
        config: validated.config
      }
    };
  }

  // bundle（仅允许引用 widgetIds，禁止内嵌 widget 源码）
  if (cfg.widget !== undefined || cfg.widgets !== undefined) {
    return {
      ok: false,
      error:
        '安全校验拦截：bundle 组合包禁止内嵌 widget 源码，请改用 widgetIds 引用已安装或内置组件 ID。'
    };
  }

  const bundleConfig: BundlePluginConfig = {};
  let partCount = 0;

  if (cfg.gem !== undefined) {
    if (!cfg.gem || typeof cfg.gem !== 'object' || Array.isArray(cfg.gem)) {
      return { ok: false, error: 'bundle.config.gem 必须是对象。' };
    }
    const res = validateGemConfig(cfg.gem as Record<string, unknown>);
    if (!res.ok) return res;
    bundleConfig.gem = res.config;
    partCount += 1;
  }

  if (cfg.theme !== undefined) {
    if (!cfg.theme || typeof cfg.theme !== 'object' || Array.isArray(cfg.theme)) {
      return { ok: false, error: 'bundle.config.theme 必须是对象。' };
    }
    const res = validateThemeConfig(cfg.theme as Record<string, unknown>);
    if (!res.ok) return res;
    bundleConfig.theme = res.config;
    partCount += 1;
  }

  if (cfg['symbol-pack'] !== undefined) {
    if (
      !cfg['symbol-pack'] ||
      typeof cfg['symbol-pack'] !== 'object' ||
      Array.isArray(cfg['symbol-pack'])
    ) {
      return { ok: false, error: 'bundle.config["symbol-pack"] 必须是对象。' };
    }
    const res = validateSymbolPackConfig(
      cfg['symbol-pack'] as Record<string, unknown>,
      `${id}_sym`,
      name
    );
    if (!res.ok) return res;
    bundleConfig['symbol-pack'] = res.config;
    partCount += 1;
  }

  if (cfg.quickCommands !== undefined) {
    if (!Array.isArray(cfg.quickCommands)) {
      return {
        ok: false,
        error: 'bundle.config.quickCommands 必须是字符串数组。'
      };
    }
    if (cfg.quickCommands.length > MAX_BUNDLE_QUICK_COMMANDS) {
      return {
        ok: false,
        error: `bundle.config.quickCommands 单包最多允许 ${MAX_BUNDLE_QUICK_COMMANDS} 条。`
      };
    }
    const commands: string[] = [];
    for (let i = 0; i < cfg.quickCommands.length; i += 1) {
      const rawCmd = cfg.quickCommands[i];
      if (typeof rawCmd !== 'string') {
        return {
          ok: false,
          error: `bundle.config.quickCommands 第 ${i + 1} 项必须是静态字符串。`
        };
      }
      const trimmed = rawCmd.trim();
      if (!trimmed) continue;
      if (Array.from(trimmed).length > MAX_BUNDLE_QUICK_COMMAND_CHARS) {
        return {
          ok: false,
          error: `bundle.config.quickCommands 第 ${i + 1} 项超出 ${MAX_BUNDLE_QUICK_COMMAND_CHARS} 字上限。`
        };
      }
      if (!commands.includes(trimmed)) {
        commands.push(trimmed);
      }
    }
    if (commands.length > 0) {
      bundleConfig.quickCommands = commands;
      partCount += 1;
    }
  }

  if (cfg.widgetIds !== undefined) {
    if (!Array.isArray(cfg.widgetIds)) {
      return {
        ok: false,
        error: 'bundle.config.widgetIds 必须是字符串数组。'
      };
    }
    const ids: string[] = [];
    for (const rawWid of cfg.widgetIds) {
      const validId = sanitizePluginId(rawWid);
      if (!validId) {
        return {
          ok: false,
          error: 'bundle.config.widgetIds 含有无效的插件 ID。'
        };
      }
      if (!ids.includes(validId)) {
        ids.push(validId);
      }
      if (ids.length >= MAX_BUNDLE_WIDGET_IDS) break;
    }
    if (ids.length > 0) {
      bundleConfig.widgetIds = ids;
      partCount += 1;
    }
  }

  if (partCount === 0) {
    return {
      ok: false,
      error:
        'Bundle 组合包至少需包含 gem、theme、symbol-pack、quickCommands 或 widgetIds 中的一项。'
    };
  }

  return {
    ok: true,
    plugin: {
      id,
      type: 'bundle',
      name,
      description,
      version,
      author,
      enabled,
      builtin,
      updatedAt,
      config: bundleConfig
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

function isQuotaExceededError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { name?: string; code?: number };
  return (
    err.name === 'QuotaExceededError' ||
    err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    err.code === 22 ||
    err.code === 1014
  );
}

function readFallbackPlugins(): DeclarativePlugin[] {
  if (typeof window === 'undefined') return [...ALL_BUILTIN_PLUGINS];
  try {
    const raw = window.localStorage.getItem(PLUGINS_FALLBACK_STORAGE_KEY);
    if (!raw) return [...ALL_BUILTIN_PLUGINS];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [...ALL_BUILTIN_PLUGINS];
    const valid = parsed
      .map((item) => validateDeclarativePlugin(item))
      .filter((res): res is { ok: true; plugin: DeclarativePlugin } => res.ok)
      .map((res) => res.plugin);
    return mergeBuiltins(valid);
  } catch {
    return [...ALL_BUILTIN_PLUGINS];
  }
}

function writeFallbackPlugins(plugins: DeclarativePlugin[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      PLUGINS_FALLBACK_STORAGE_KEY,
      JSON.stringify(plugins)
    );
  } catch (err) {
    if (isQuotaExceededError(err)) {
      throw new Error(
        '浏览器本地存储空间已满（QuotaExceededError），无法保存插件。请删除部分旧插件或清理缓存后重试。'
      );
    }
    throw new Error('浏览器本地存储写入失败，插件未能保存。');
  }
}

function mergeBuiltins(existing: DeclarativePlugin[]): DeclarativePlugin[] {
  const byId = new Map<string, DeclarativePlugin>();
  for (const builtin of ALL_BUILTIN_PLUGINS) {
    byId.set(builtin.id, builtin);
  }
  for (const item of existing) {
    const builtinMatch = ALL_BUILTIN_PLUGINS.find((b) => b.id === item.id);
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
 * 确保 3 套内置 Gem 与 2 套内置数学沙箱组件元信息写入本地仓储
 */
export async function ensureBuiltinPlugins(): Promise<DeclarativePlugin[]> {
  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    const merged = mergeBuiltins(readFallbackPlugins());
    try {
      writeFallbackPlugins(merged);
    } catch {
      // 初始化回退仅尽力持久化内置列表
    }
    return merged;
  }

  const rows = await db.declarativePlugins.toArray();
  // 清理已下线的内置矩阵沙盒残留记录，避免污染管理列表
  const retiredIds = rows
    .map((r) => r.id)
    .filter((id) => RETIRED_BUILTIN_WIDGET_IDS.has(id));
  if (retiredIds.length > 0) {
    await db.declarativePlugins.bulkDelete(retiredIds);
  }
  const parsed = rows
    .filter((r) => !RETIRED_BUILTIN_WIDGET_IDS.has(r.id))
    .map(fromRecord)
    .filter((p): p is DeclarativePlugin => p !== null);

  const existingIds = new Set(parsed.map((p) => p.id));
  const missingBuiltins = ALL_BUILTIN_PLUGINS.filter(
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

  try {
    await db.declarativePlugins.put(toRecord(saved));
  } catch (err) {
    if (isQuotaExceededError(err)) {
      throw new Error(
        '浏览器 IndexedDB 存储空间已满（QuotaExceededError），无法保存该插件，请清理空间后重试。'
      );
    }
    throw err;
  }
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
  if (
    !target ||
    target.builtin ||
    ALL_BUILTIN_PLUGINS.some((b) => b.id === target.id)
  ) {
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
      description: overrides?.description?.trim() ?? source.description,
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

export interface ImportPluginOptions {
  /** 非 widget 插件体积上限（轻量 32 KB / 标准 128 KB） */
  maxBytes?: number;
  /** widget 插件手动导入体积上限（轻量 64 KB / 标准 256 KB） */
  maxWidgetBytes?: number;
  /** 路径来源：ai 路径统一将 widget 硬上限收紧为 64 KB */
  source?: 'manual' | 'ai';
}

/**
 * 声明式插件导入二段式统一安全校验口（手动导入与 Agent install_declarative_plugin 共用）：
 * 1. 第一段：按较宽松硬上限（手动 maxWidgetBytes 64/256 KB；AI 统一 64 KB）防超大文本拖垮 JSON.parse
 * 2. 解析 JSON 并校验根节点与禁止 builtin: true
 * 3. 第二段：拿到 parsed.type 后，非 widget 类型再按 maxBytes（32/128 KB）收紧校验
 * 4. 执行 Schema、定向脚本豁免与全字段原型污染校验，拦截 builtin- 前缀与内置 ID 冲突，强置 builtin: undefined
 */
export function validateImportableDeclarativePluginJson(
  rawText: string,
  options: ImportPluginOptions = {}
): PluginValidationResult {
  const source = options.source ?? 'manual';
  const maxPluginBytes =
    typeof options.maxBytes === 'number' && options.maxBytes > 0
      ? options.maxBytes
      : DEFAULT_MAX_PLUGIN_JSON_BYTES;
  const maxWidgetBytes =
    typeof options.maxWidgetBytes === 'number' && options.maxWidgetBytes > 0
      ? options.maxWidgetBytes
      : source === 'ai'
        ? AI_MAX_WIDGET_JSON_BYTES
        : DEFAULT_MAX_WIDGET_JSON_BYTES;

  const stage1Cap =
    source === 'ai'
      ? Math.max(maxPluginBytes, maxWidgetBytes)
      : Math.max(maxPluginBytes, maxWidgetBytes);

  const byteLength = new TextEncoder().encode(rawText).byteLength;
  if (byteLength > stage1Cap) {
    const limitKb = Math.round(stage1Cap / 1024);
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

  const parsedObj = parsed as Record<string, unknown>;
  if (parsedObj.builtin === true) {
    return {
      ok: false,
      error: '安全校验拦截：禁止导入声明 builtin: true 的伪造内置插件。'
    };
  }

  // 第二段体积收紧：非 widget 类型严格受 maxPluginBytes（32/128 KB）限制
  const effectiveCap =
    parsedObj.type === 'widget' ? maxWidgetBytes : maxPluginBytes;
  if (byteLength > effectiveCap) {
    const limitKb = Math.round(effectiveCap / 1024);
    const actualKb = (byteLength / 1024).toFixed(1);
    return {
      ok: false,
      error:
        parsedObj.type === 'widget'
          ? `Widget 组件体积超出当前上限（${actualKb} KB > ${limitKb} KB），请精简源码后重试。`
          : `插件 JSON 体积超出非组件上限（${actualKb} KB > ${limitKb} KB），请精简后重试。`
    };
  }

  const validation = validateDeclarativePlugin(parsed);
  if (!validation.ok) {
    return validation;
  }

  if (
    validation.plugin.id.toLowerCase().startsWith('builtin-') ||
    ALL_BUILTIN_PLUGINS.some((b) => b.id === validation.plugin.id)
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

  try {
    const saved = await saveDeclarativePlugin({
      ...validation.plugin,
      builtin: undefined
    });
    return { ok: true, plugin: saved };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : '保存插件到本地存储时失败，请检查可用空间。'
    };
  }
}

export async function exportDeclarativePluginJson(
  plugin: DeclarativePlugin
): Promise<void> {
  let exportCandidate: DeclarativePlugin = plugin;
  if (plugin.type === 'widget' && plugin.builtin) {
    const { loadBuiltinWidgetSource } = await import(
      '../widgets/builtinWidgetLoader'
    );
    const source = await loadBuiltinWidgetSource(plugin.id);
    if (source) {
      exportCandidate = {
        ...plugin,
        config: {
          ...plugin.config,
          html: source.html,
          css: source.css,
          js: source.js
        }
      };
    }
  }
  const { builtin: _ignored, ...exportable } = exportCandidate;
  const fileName = sanitizeExportFilename(`plugin-${plugin.id}`, '.json');
  await exportFile({
    content: JSON.stringify(exportable, null, 2),
    fileName,
    mimeType: 'application/json;charset=utf-8',
    shareTitle: `SocraticCalc 插件：${plugin.name}`
  });
}

export function themeConfigToPresetDefinition(params: {
  id: string;
  name: string;
  description?: string;
  config: ThemePluginConfig;
}): ThemePresetDefinition {
  const c = params.config.colors;
  return {
    id: params.id,
    name: params.name,
    description: params.description || '自定义主题插件',
    mode: params.config.mode,
    isCustomPlugin: true,
    colors: {
      frame: c.frame,
      canvas: c.canvas,
      surface: c.surface,
      ink: c.ink,
      muted: c.muted,
      accent: c.accent,
      accentHover:
        c.accentHover ?? deriveAccentHover(c.accent, params.config.mode === 'dark'),
      accentSoft:
        c.accentSoft ??
        deriveAccentSoft(c.accent, c.canvas, params.config.mode === 'dark')
    }
  };
}

export function themePluginToPresetDefinition(
  plugin: DeclarativePlugin
): ThemePresetDefinition | null {
  if (plugin.type !== 'theme') return null;
  return themeConfigToPresetDefinition({
    id: plugin.id,
    name: plugin.name,
    description: plugin.description,
    config: plugin.config
  });
}

export interface ExpandedActivePlugins {
  enabledGems: GemPlugin[];
  customThemes: ThemePresetDefinition[];
  extraSymbolGroups: MathSymbolGroup[];
  quickCommands: ActiveQuickCommand[];
  enabledWidgets: WidgetPlugin[];
  allWidgets: WidgetPlugin[];
  enabledSkills: SkillPlugin[];
}

/**
 * 从单记录插件列表原子派生所有运行时能力（bundle 子项使用 <bundleId>:<part> 命名空间 ID）
 */
export function expandActivePlugins(
  plugins: DeclarativePlugin[]
): ExpandedActivePlugins {
  const enabledGems: GemPlugin[] = [];
  const customThemes: ThemePresetDefinition[] = [];
  const extraSymbolGroups: MathSymbolGroup[] = [];
  const quickCommands: ActiveQuickCommand[] = [];
  const enabledWidgets: WidgetPlugin[] = [];
  const allWidgets: WidgetPlugin[] = [];
  const enabledSkills: SkillPlugin[] = [];

  for (const plugin of plugins) {
    if (RETIRED_BUILTIN_WIDGET_IDS.has(plugin.id)) {
      continue;
    }
    if (plugin.type === 'widget') {
      allWidgets.push(plugin);
      if (plugin.enabled) {
        enabledWidgets.push(plugin);
      }
      continue;
    }

    if (!plugin.enabled) continue;

    if (plugin.type === 'skill') {
      enabledSkills.push(plugin);
      continue;
    }

    if (plugin.type === 'gem') {
      enabledGems.push(plugin);
      continue;
    }

    if (plugin.type === 'theme') {
      const preset = themePluginToPresetDefinition(plugin);
      if (preset) customThemes.push(preset);
      continue;
    }

    if (plugin.type === 'symbol-pack') {
      extraSymbolGroups.push({
        id: plugin.id,
        label: plugin.config.groupLabel,
        items: plugin.config.items.map((item) => ({
          id: item.id,
          label: item.label,
          latex: item.latex,
          title: item.title ?? item.latex,
          slotOffset: item.slotOffset,
          secondSlotOffset: item.secondSlotOffset
        }))
      });
      continue;
    }

    if (plugin.type === 'bundle') {
      if (plugin.config.gem) {
        enabledGems.push({
          id: `${plugin.id}:gem`,
          type: 'gem',
          name: `${plugin.name} · 导师`,
          description: plugin.description,
          version: plugin.version,
          author: plugin.author,
          enabled: true,
          updatedAt: plugin.updatedAt,
          config: plugin.config.gem
        });
      }

      if (plugin.config.theme) {
        customThemes.push(
          themeConfigToPresetDefinition({
            id: `${plugin.id}:theme`,
            name: `${plugin.name} · 主题`,
            description: plugin.description || '组合包内含主题',
            config: plugin.config.theme
          })
        );
      }

      if (plugin.config['symbol-pack']) {
        const pack: SymbolPackPluginConfig = plugin.config['symbol-pack'];
        extraSymbolGroups.push({
          id: `${plugin.id}:symbol-pack`,
          label: pack.groupLabel,
          items: pack.items.map((item) => ({
            id: `${plugin.id}:${item.id}`,
            label: item.label,
            latex: item.latex,
            title: item.title ?? item.latex,
            slotOffset: item.slotOffset,
            secondSlotOffset: item.secondSlotOffset
          }))
        });
      }

      if (plugin.config.quickCommands && quickCommands.length < MAX_GLOBAL_QUICK_COMMANDS) {
        for (let idx = 0; idx < plugin.config.quickCommands.length; idx += 1) {
          if (quickCommands.length >= MAX_GLOBAL_QUICK_COMMANDS) break;
          const text = plugin.config.quickCommands[idx].trim();
          if (!text) continue;
          quickCommands.push({
            id: `${plugin.id}:cmd:${idx}`,
            bundleId: plugin.id,
            bundleName: plugin.name,
            text
          });
        }
      }
    }
  }

  return {
    enabledGems,
    customThemes,
    extraSymbolGroups,
    quickCommands,
    enabledWidgets,
    allWidgets,
    enabledSkills
  };
}

/**
 * 按触发词与分词重合度匹配最相关的启用中 Skill（支持同时注入多个 Skill）
 */
export function matchRelevantSkills(
  enabledSkills: ReadonlyArray<SkillPlugin>,
  queryText: string,
  maxCount = 3
): SkillPlugin[] {
  const cleaned = queryText.trim();
  if (!cleaned || enabledSkills.length === 0) return [];
  const lower = cleaned.toLowerCase();
  const queryTokens = new Set(tokenizeForRag(cleaned));

  const scored = enabledSkills
    .map((skill) => {
      let score = 0;
      for (const trigger of skill.config.triggers) {
        const lt = trigger.toLowerCase().trim();
        if (!lt) continue;
        if (lower.includes(lt)) score += 3;
      }
      const metaTokens = tokenizeForRag(
        `${skill.name} ${skill.description ?? ''} ${skill.config.triggers.join(' ')}`
      );
      for (const tok of metaTokens) {
        if (queryTokens.has(tok)) score += 1;
      }
      return { skill, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  return scored.slice(0, maxCount).map((entry) => entry.skill);
}

export function resolveBundleWidgetStatuses(
  bundle: BundlePlugin,
  plugins: DeclarativePlugin[]
): BundleWidgetRefStatus[] {
  const widgetIds = bundle.config.widgetIds ?? [];
  if (widgetIds.length === 0) return [];
  const widgetMap = new Map(
    plugins
      .filter((p): p is WidgetPlugin => p.type === 'widget')
      .map((w) => [w.id, w])
  );
  return widgetIds.map((widgetId) => {
    if (RETIRED_BUILTIN_WIDGET_IDS.has(widgetId)) {
      return {
        widgetId,
        status: 'retired',
        widgetName: '矩阵初等行变换沙盒'
      };
    }
    const found = widgetMap.get(widgetId);
    if (!found) {
      return { widgetId, status: 'missing' };
    }
    return {
      widgetId,
      status: found.enabled ? 'enabled' : 'disabled',
      widgetName: found.name
    };
  });
}

// 保持未使用类型导出兼容性提示
export type { SymbolPackPlugin };
