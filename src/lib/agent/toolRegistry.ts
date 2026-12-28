import {
  syncMistakesFromLocalStorageToDexie
} from '../../services/mistakeStorage';
import type {
  AgentToolName,
  AgentToolTraceEntry,
  LlmToolDefinition,
  ToolUndoAction
} from '../../types/agent';
import type { MemoryKind } from '../../types/memory';
import type { SubjectType } from '../../types/rag';
import type { SearchAndAgentConfig } from '../../types/search';
import { loadCoachExamLocks } from '../coach/coachRepo';
import {
  filterMistakesWithExamLocks,
  getActiveExamLocks,
  loadActiveExamLocksSync
} from '../coach/examLockGuard';
import { createMemory, deleteMemory } from '../db/memoryRepo';
import {
  createFlashcards,
  deleteFlashcard,
  listDueFlashcards
} from '../plugins/flashcardService';
import {
  containsForbiddenKeysOrDeepNesting,
  expandActivePlugins,
  listDeclarativePlugins,
  MAX_WIDGET_DEFAULT_PROPS_BYTES,
  RETIRED_BUILTIN_WIDGET_IDS,
  validateImportableDeclarativePluginJson
} from '../plugins/pluginRepo';
import {
  createStudyDocAsync,
  deleteStudyDocByIdAsync,
  getAllExamChunks,
  loadExamDocumentsAsync
} from '../rag/examStorage';
import {
  DEFAULT_MIN_SCORE,
  retrieveExamChunks
} from '../rag/retriever';
import {
  getQuotaLimits,
  performWebSearch
} from '../search/searchConfigStorage';
import {
  generateCanvasArtifactId,
  saveCanvasArtifact
} from '../widgets/canvasArtifactStorage';
import { markWidgetFreshlyInvoked } from '../widgets/widgetRuntimeManager';
import { verifyMathNumerically, type VerifyMathInput } from './mathVerifier';

export const TOOL_LABELS: Record<AgentToolName, string> = {
  search_local_exams: '检索本地真题库',
  query_mistakes: '查询本地错题本',
  list_due_flashcards: '查看待复习抽认卡',
  web_search: '联网检索公开资料',
  create_study_doc: '沉淀学习笔记',
  create_flashcards: '生成抽认卡',
  save_learner_memory: '保存长期学情记忆',
  install_declarative_plugin: '提议安装声明式插件',
  render_interactive_widget: '呼出交互式数学沙箱',
  render_canvas_artifact: '生成分屏交互 Canvas',
  verify_math_numerically: '数值抽点验算'
};

export const AGENT_TOOL_DEFINITIONS: ReadonlyArray<LlmToolDefinition> = [
  {
    type: 'function',
    function: {
      name: 'search_local_exams',
      description:
        '检索本地 Markdown 期末真题库与学习笔记，并同步匹配内置高频数理定理速查库（严格遵守防剧透，仅返回考点标签、定理条件与核心思路提示，遵守当前 RAG 开关与 Gem 绑定文档优先级）。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '检索关键词或 LaTeX 公式片段' },
          subject: {
            type: 'string',
            enum: ['calculus', 'linalg'],
            description: '可选学科过滤'
          },
          topK: {
            type: 'number',
            description: '返回条数（1~5，默认 3）'
          }
        },
        required: ['query']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'query_mistakes',
      description: '查询用户本地错题本，了解近期易错考点与错误原因。',
      parameters: {
        type: 'object',
        properties: {
          subject: {
            type: 'string',
            enum: ['calculus', 'linalg'],
            description: '可选学科过滤'
          },
          keyword: { type: 'string', description: '可选主题或关键词过滤' },
          limit: { type: 'number', description: '最多返回条数（默认 8）' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_due_flashcards',
      description: '查看抽认卡插件中当前到期需要复习的卡片。',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: '最多返回条数（默认 8）' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'web_search',
      description:
        '优先 0ms 匹配内置本科数理高频定理速查库，并通过受控无状态 /api/search 检索数学定理定义、论文或背景资料（BYOK 博查/Tavily 优先，无 Key 走大陆直连 OpenAlex / 精确 arXiv，Wikipedia 低优先级兜底）。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '搜索关键词' },
          limit: { type: 'number', description: '返回条数（1~10，默认 5）' }
        },
        required: ['query']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'create_study_doc',
      description:
        '将梳理好的方法总结或错题复盘笔记保存为本地真题库 Markdown 文档（自动补齐 # / ## 标题以便立即可被 RAG 检索，用户可一键撤销）。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '笔记标题' },
          markdown: { type: 'string', description: 'Markdown 正文（支持 LaTeX 公式）' },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: '可选考点标签列表'
          },
          subject: {
            type: 'string',
            enum: ['calculus', 'linalg'],
            description: '可选学科归属'
          }
        },
        required: ['title', 'markdown']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'create_flashcards',
      description:
        '批量创建 1~5 张复习抽认卡并写入内置抽认卡插件（支持正面提问、背面方法要点与标签，用户可一键撤销）。',
      parameters: {
        type: 'object',
        properties: {
          cards: {
            type: 'array',
            description: '待创建抽认卡数组（最多 5 张）',
            items: {
              type: 'object',
              properties: {
                front: { type: 'string' },
                back: { type: 'string' },
                deck: { type: 'string' },
                subject: { type: 'string', enum: ['calculus', 'linalg'] },
                tags: { type: 'array', items: { type: 'string' } }
              },
              required: ['front', 'back']
            }
          }
        },
        required: ['cards']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'save_learner_memory',
      description:
        '记录一条结构化长期学情记忆（学习偏好 preference / 薄弱点 weakness / 里程碑 milestone），供后续对话精准召回，用户可一键撤销。',
      parameters: {
        type: 'object',
        properties: {
          kind: {
            type: 'string',
            enum: ['preference', 'weakness', 'milestone']
          },
          topic: { type: 'string', description: '简短主题（如：泰勒展开阶数）' },
          insight: { type: 'string', description: '具体学情描述或偏好说明' },
          tags: { type: 'array', items: { type: 'string' } }
        },
        required: ['kind', 'topic', 'insight']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'install_declarative_plugin',
      description:
        '提交一个声明式插件（gem / theme / symbol-pack / bundle / skill 或沙箱 widget）进行安全校验并生成预览卡片，须待用户点击「确认安装」后才落库生效。严禁伪造 builtin: true 或 builtin- 前缀 ID；widget 仅接受拆分 html/css/js 并在无同源沙箱内运行；bundle 仅允许通过 widgetIds 引用组件，不得内嵌源码。',
      parameters: {
        type: 'object',
        properties: {
          pluginJson: {
            type: 'string',
            description:
              '完整的插件 JSON 字符串（顶层必填 id（2~64位字母/数字/-/_，严禁 builtin- 前缀）、type、name（≤40字）、config；非 widget 受配额上限 32/128/256 KB，AI widget 上限 64/64/128 KB）。最小合法示例：\n- symbol-pack（items 1~30项，label≤16字，latex≤160字）：{"id":"custom-sym-prob","type":"symbol-pack","name":"概率符号包","config":{"groupLabel":"概率","items":[{"id":"pa","label":"P(A)","latex":"P(A)","title":"事件概率"}]}}\n- theme（mode 须为 "light" 或 "dark"，colors 6个6位HEX色值全必填）：{"id":"custom-theme-warm","type":"theme","name":"自定义主题","config":{"mode":"light","colors":{"frame":"#efebe2","canvas":"#fbf9f5","surface":"#f5f1e8","ink":"#1c1a17","muted":"#6b655c","accent":"#a65d37"}}}\n- gem（strategyPrompt 必填）：{"id":"custom-gem-coach","type":"gem","name":"专项导师","config":{"badge":"专项","suggestedSubject":"calculus","strategyPrompt":"仅针对具体题目分步引导，严禁直接给答案"}}\n- widget（html 仅允许 body 片段且必填）：{"id":"custom-widget-demo","type":"widget","name":"交互小组件","config":{"html":"<div id=\\"app\\"></div>","css":".box{}","js":"// 纯原生 JS","defaultHeight":320}}'
          }
        },
        required: ['pluginJson']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'render_interactive_widget',
      description:
        '在对话中渲染一个已启用且已安装的沙箱交互组件（如 builtin-widget-function-plot 函数图像与极限/切线探索器）。严守 AC-2 防剧透，不可通过组件直接给出最终答案。',
      parameters: {
        type: 'object',
        properties: {
          widgetId: {
            type: 'string',
            description: '已启用的 widget 插件 ID（如 builtin-widget-function-plot）'
          },
          props: {
            type: 'string',
            description:
              '可选初始参数 JSON 对象字符串（UTF-8 ≤ 2 KB，如 "{\"expr\":\"sin(x)\"}"）'
          },
          title: {
            type: 'string',
            description: '可选展示标题（≤ 60 字）'
          }
        },
        required: ['widgetId']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'render_canvas_artifact',
      description:
        '按需生成一个在对话内先显示入口卡片、用户点击后展开右侧分屏面板的交互式数学 Canvas 演示（源码写入本地 Dexie，不塞入对话历史）。严格遵守 html 仅 body 片段、同步暖赭石/深色 CSS 变量、禁用 eval/外网请求。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Canvas 标题（≤ 60 字）' },
          html: {
            type: 'string',
            description: '仅允许 HTML body 片段，严禁 <!doctype>/<html>/<head>/<body>/<base>/<meta refresh>'
          },
          css: {
            type: 'string',
            description: '样式文本（优先使用宿主 RGB CSS 变量：--color-canvas/--color-surface/--color-ink/--color-muted/--color-accent）'
          },
          js: {
            type: 'string',
            description: '纯原生 JS（无 eval/new Function/外网请求），可通过 window.SocraticWidget 接入主题与插入公式'
          },
          summary: {
            type: 'string',
            description: '可选简短演示说明（≤ 200 字）'
          }
        },
        required: ['title', 'html', 'css', 'js']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'verify_math_numerically',
      description:
        '零依赖确定性数学数值验算器（纯安全解析，支持 equivalence / derivative / indefinite_integral / definite_integral / equation_root / matrix_det；ln 与 log 均取自然对数，log10 与 lg 取常用对数；expectedValue/root/lower/upper 支持数字或常量表达式如 "pi/4"、"sqrt(2)"；matrix_det 支持 2×2 或 3×3 数值行列式验算）。最小示例：{"mode":"matrix_det","matrix":[[1,2],[3,4]],"expectedValue":-2}。用于核对学生提交结果或分步/最终解析验算（严守 AC-2，第 1 轮具体解题不得剧透最终答案）。',
      parameters: {
        type: 'object',
        properties: {
          mode: {
            type: 'string',
            enum: [
              'equivalence',
              'derivative',
              'indefinite_integral',
              'definite_integral',
              'equation_root',
              'matrix_det'
            ],
            description: '验算模式'
          },
          exprA: { type: 'string', description: 'equivalence 表达式 A（或 expr）' },
          exprB: { type: 'string', description: 'equivalence 表达式 B（或 expected）' },
          expr: { type: 'string', description: 'derivative 原函数 f(x)' },
          expected: { type: 'string', description: 'derivative 期望导数 f\'(x)' },
          integrand: { type: 'string', description: '被积函数' },
          antiderivative: { type: 'string', description: '原函数（自动兼容 + C）' },
          lower: {
            type: 'string',
            description: '定积分下限（数值或表达式字符串，如 "0"、"pi/6"）'
          },
          upper: {
            type: 'string',
            description: '定积分上限（数值或表达式字符串，如 "1"、"pi"）'
          },
          expectedValue: {
            type: 'string',
            description: '定积分或行列式期望值（如 "0.5"、"pi/4"、"-2"）'
          },
          lhs: { type: 'string', description: '方程左侧表达式' },
          rhs: { type: 'string', description: '方程右侧表达式（默认 "0"）' },
          root: {
            type: 'string',
            description: '方程候选根（如 "1.414"、"sqrt(2)"）'
          },
          matrix: {
            type: 'string',
            description:
              'matrix_det 模式的 2×2 或 3×3 方阵（JSON 二维数组字符串如 "[[1,2],[3,4]]"、分号格式或 LaTeX 矩阵）'
          },
          domain: {
            type: 'array',
            items: { type: 'number' },
            description: '可选抽样区间 [min, max]'
          }
        },
        required: ['mode']
      }
    }
  }
];

export interface AgentToolExecutionContext {
  sessionId: string;
  sessionTitle: string;
  subject: SubjectType;
  enableRag: boolean;
  boundRagDocIds?: string[];
  flashcardEnabled: boolean;
  searchConfig: SearchAndAgentConfig;
  /** 本轮工具链或当前会话历史 toolTrace 曾调用过 web_search 时置 true */
  usedWebSearch?: boolean;
  signal?: AbortSignal;
  step?: number;
}

export interface AgentToolExecutionResult {
  toolMessageContent: string;
  trace: AgentToolTraceEntry;
}

function generateTraceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `tr_${crypto.randomUUID()}`;
  }
  return `tr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function safeParseArgs(rawArgs: string): Record<string, unknown> {
  if (!rawArgs || !rawArgs.trim()) return {};
  try {
    const parsed = JSON.parse(rawArgs) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export async function executeAgentToolCall(
  toolName: string,
  rawArgs: string,
  ctx: AgentToolExecutionContext
): Promise<AgentToolExecutionResult> {
  const startedAt = Date.now();
  const traceId = generateTraceId();
  const args = safeParseArgs(rawArgs);
  const label =
    TOOL_LABELS[toolName as AgentToolName] ?? `工具：${toolName}`;

  const finish = (
    payload: unknown,
    tracePatch: Omit<AgentToolTraceEntry, 'id' | 'toolName' | 'label' | 'durationMs' | 'step'>
  ): AgentToolExecutionResult => ({
    toolMessageContent: JSON.stringify(payload),
    trace: {
      id: traceId,
      toolName,
      label,
      durationMs: Math.max(1, Date.now() - startedAt),
      step: ctx.step,
      ...tracePatch
    }
  });

  try {
    if (toolName === 'search_local_exams') {
      if (!ctx.enableRag) {
        return finish(
          { ok: false, message: '用户已关闭本地真题库（RAG）关联开关。' },
          { status: 'error', summary: 'RAG 开关已关闭，未检索本地真题库。' }
        );
      }
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      if (!query) {
        return finish(
          { ok: false, error: 'query 不能为空' },
          { status: 'error', summary: '缺少检索关键词 query。' }
        );
      }
      const docs = await loadExamDocumentsAsync();
      const enabledDocIds = new Set(docs.filter((d) => d.enabled).map((d) => d.id));
      const docTitleMap = new Map(docs.map((d) => [d.id, d.title]));
      const subjectFilter: SubjectType | undefined =
        args.subject === 'calculus' || args.subject === 'linalg'
          ? args.subject
          : undefined;
      const chunks = getAllExamChunks(docs, {
        onlyEnabled: true,
        subject: subjectFilter
      });
      const topK =
        typeof args.topK === 'number'
          ? Math.max(1, Math.min(5, Math.round(args.topK)))
          : 3;

      const activeBound = (ctx.boundRagDocIds ?? []).filter((id) =>
        enabledDocIds.has(id)
      );
      let hits =
        activeBound.length > 0
          ? retrieveExamChunks(query, chunks, {
              subject: subjectFilter,
              topK,
              minScore: DEFAULT_MIN_SCORE,
              enabledDocIds: activeBound
            })
          : [];
      if (hits.length === 0) {
        hits = retrieveExamChunks(query, chunks, {
          subject: subjectFilter,
          topK,
          minScore: DEFAULT_MIN_SCORE
        });
      }

      const items = hits.map((h) => ({
        docId: h.chunk.docId,
        docTitle: docTitleMap.get(h.chunk.docId) ?? h.chunk.sourceFile,
        title: h.chunk.title,
        score: h.score,
        tags: h.chunk.tags,
        hintSummary: h.chunk.hintSummary
      }));

      const { lookupLocalMathTheorems } = await import('../rag/mathTheorems');
      const localTheorems = lookupLocalMathTheorems(query, 3).map((t) => ({
        id: t.id,
        title: t.title,
        subject: t.subject,
        statement: t.statement,
        conditions: t.conditions,
        commonPitfall: t.commonPitfall
      }));

      const summaryParts: string[] = [];
      if (items.length > 0) {
        summaryParts.push(
          `命中 ${items.length} 条真题/笔记线索（最高匹配 ${Math.round(items[0].score * 100)}%）`
        );
      }
      if (localTheorems.length > 0) {
        summaryParts.push(`本地数理定理速查命中 ${localTheorems.length} 条`);
      }

      return finish(
        {
          ok: true,
          count: items.length,
          items,
          ...(localTheorems.length > 0
            ? {
                localTheorems,
                note: '已附带权威「本地数理定理速查」条目；回答具体解题仍严守 AC-2 防剧透铁律。'
              }
            : {})
        },
        {
          status: 'success',
          summary:
            summaryParts.length > 0
              ? summaryParts.join('，')
              : '未命中高相关真题、学习笔记或本地定理。',
          viewAction: { type: 'open_tab', tab: 'rag', label: '查看真题库' }
        }
      );
    }

    if (toolName === 'query_mistakes') {
      const mistakes = await syncMistakesFromLocalStorageToDexie();
      let activeLocks = loadActiveExamLocksSync();
      try {
        activeLocks = getActiveExamLocks(await loadCoachExamLocks());
      } catch {
        // 兜底使用同步镜像中的禁读锁
      }
      const { unlocked: unlockedMistakes } = filterMistakesWithExamLocks(
        mistakes,
        activeLocks
      );
      const subjectFilter =
        args.subject === 'calculus' || args.subject === 'linalg'
          ? args.subject
          : undefined;
      const kw =
        typeof args.keyword === 'string' ? args.keyword.trim().toLowerCase() : '';
      const limit =
        typeof args.limit === 'number'
          ? Math.max(1, Math.min(20, Math.round(args.limit)))
          : 8;

      const filtered = unlockedMistakes
        .filter((m) => {
          if (subjectFilter && m.subject !== subjectFilter) return false;
          if (!kw) return true;
          return (
            m.topic.toLowerCase().includes(kw) ||
            m.question.toLowerCase().includes(kw) ||
            m.tags.some((t) => t.toLowerCase().includes(kw))
          );
        })
        .slice(0, limit);

      return finish(
        {
          ok: true,
          totalCount: unlockedMistakes.length,
          matchedCount: filtered.length,
          items: filtered.map((m) => ({
            id: m.id,
            subject: m.subject,
            topic: m.topic,
            tags: m.tags,
            wrongAttempt: m.wrongAttempt,
            correctIdea: m.correctIdea
          }))
        },
        {
          status: 'success',
          summary: `已同步错题本（共 ${unlockedMistakes.length} 题，命中 ${filtered.length} 条）。`,
          viewAction: { type: 'open_tab', tab: 'notebook', label: '打开错题本' }
        }
      );
    }

    if (toolName === 'list_due_flashcards') {
      if (!ctx.flashcardEnabled) {
        return finish(
          {
            ok: false,
            disabled: true,
            message: '内置抽认卡插件当前已关闭，可在「个性化」弹层重新开启。'
          },
          {
            status: 'error',
            summary: '抽认卡插件已关闭，无法读取待复习卡片。'
          }
        );
      }
      const due = await listDueFlashcards();
      const limit =
        typeof args.limit === 'number'
          ? Math.max(1, Math.min(20, Math.round(args.limit)))
          : 8;
      const sliced = due.slice(0, limit);
      return finish(
        {
          ok: true,
          dueCount: due.length,
          items: sliced.map((c) => ({
            id: c.id,
            deck: c.deck,
            subject: c.subject,
            front: c.front,
            tags: c.tags
          }))
        },
        {
          status: 'success',
          summary: `当前共有 ${due.length} 张抽认卡待复习。`,
          viewAction: { type: 'open_tab', tab: 'flashcards', label: '去复习' }
        }
      );
    }

    if (toolName === 'web_search') {
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      if (!query) {
        return finish(
          { ok: false, error: 'query 不能为空' },
          { status: 'error', summary: '缺少搜索关键词 query。' }
        );
      }
      const limit =
        typeof args.limit === 'number'
          ? Math.max(1, Math.min(10, Math.round(args.limit)))
          : 5;
      const { lookupLocalMathTheorems } = await import('../rag/mathTheorems');
      const localTheorems = lookupLocalMathTheorems(query, 3).map((t) => ({
        id: t.id,
        title: t.title,
        subject: t.subject,
        statement: t.statement,
        conditions: t.conditions,
        commonPitfall: t.commonPitfall
      }));
      const res = await performWebSearch({
        query,
        config: ctx.searchConfig,
        limit,
        signal: ctx.signal
      });
      const hasLocalHits = localTheorems.length > 0;
      const isLocalOnly = res.fallback === 'local_only';
      const payload = hasLocalHits
        ? {
            ...res,
            localTheorems,
            note: '已优先匹配权威「本地数理定理速查」条目，请核对定理前提条件后再作引导。'
          }
        : res;

      let summaryText: string;
      if (isLocalOnly && hasLocalHits) {
        summaryText = `本地定理速查命中 ${localTheorems.length} 条（联网源暂不可达，已自动兜底）。`;
      } else if (isLocalOnly) {
        summaryText = res.warning || '联网搜索超时或不可达，已降级本地模式。';
      } else if (hasLocalHits) {
        summaryText = `本地定理速查命中 ${localTheorems.length} 条，并通过 ${res.provider} 检索到 ${res.results.length} 条参考结果。`;
      } else {
        summaryText = `通过 ${res.provider} 检索到 ${res.results.length} 条参考结果。`;
      }

      return finish(payload, {
        status: isLocalOnly && !hasLocalHits ? 'error' : 'success',
        summary: summaryText
      });
    }

    if (toolName === 'create_study_doc') {
      const title = typeof args.title === 'string' ? args.title.trim() : '';
      const markdown =
        typeof args.markdown === 'string' ? args.markdown.trim() : '';
      const tags = Array.isArray(args.tags)
        ? args.tags.filter((t): t is string => typeof t === 'string')
        : undefined;
      const subjectMode =
        args.subject === 'calculus' || args.subject === 'linalg'
          ? args.subject
          : 'auto';

      const created = await createStudyDocAsync({
        title,
        markdown,
        tags,
        subjectMode
      });
      if (!created.ok) {
        return finish(
          { ok: false, error: created.error },
          { status: 'error', summary: created.error }
        );
      }

      return finish(
        {
          ok: true,
          docId: created.doc.id,
          title: created.doc.title,
          chunkCount: created.chunks.length
        },
        {
          status: 'success',
          summary: `已沉淀笔记《${created.doc.title}》（切分 ${created.chunks.length} 块，立即可被 RAG 检索）。`,
          undoAction: {
            type: 'delete_study_doc',
            docId: created.doc.id,
            title: created.doc.title
          },
          viewAction: { type: 'open_tab', tab: 'rag', label: '查看真题库' }
        }
      );
    }

    if (toolName === 'create_flashcards') {
      if (!ctx.flashcardEnabled) {
        return finish(
          {
            ok: false,
            disabled: true,
            message: '内置抽认卡插件已关闭，请先在「个性化」弹层开启抽认卡插件。'
          },
          { status: 'error', summary: '抽认卡插件已关闭，无法创建卡片。' }
        );
      }
      const rawCards = Array.isArray(args.cards) ? args.cards.slice(0, 5) : [];
      const inputs = rawCards
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .map((c) => ({
          front: typeof c.front === 'string' ? c.front.trim() : '',
          back: typeof c.back === 'string' ? c.back.trim() : '',
          deck: typeof c.deck === 'string' ? c.deck.trim() : undefined,
          subject: (c.subject === 'linalg'
            ? 'linalg'
            : c.subject === 'calculus'
              ? 'calculus'
              : ctx.subject) as SubjectType,
          tags: Array.isArray(c.tags)
            ? c.tags.filter((t): t is string => typeof t === 'string')
            : [],
          sourceSessionId: ctx.sessionId,
          sourceSessionTitle: ctx.sessionTitle
        }))
        .filter((c) => c.front && c.back);

      if (inputs.length === 0) {
        return finish(
          { ok: false, error: '未提供有效的正反面抽认卡内容。' },
          { status: 'error', summary: '未提供有效抽认卡数据。' }
        );
      }

      const created = await createFlashcards(inputs);
      return finish(
        {
          ok: true,
          count: created.length,
          cardIds: created.map((c) => c.id)
        },
        {
          status: 'success',
          summary: `已生成 ${created.length} 张抽认卡并写入「抽认卡」插件。`,
          undoAction: {
            type: 'delete_flashcards',
            cardIds: created.map((c) => c.id)
          },
          viewAction: { type: 'open_tab', tab: 'flashcards', label: '去复习' }
        }
      );
    }

    if (toolName === 'save_learner_memory') {
      const kind: MemoryKind =
        args.kind === 'preference' ||
        args.kind === 'weakness' ||
        args.kind === 'milestone'
          ? args.kind
          : 'weakness';
      const topic = typeof args.topic === 'string' ? args.topic.trim() : '';
      const insight = typeof args.insight === 'string' ? args.insight.trim() : '';
      const tags = Array.isArray(args.tags)
        ? args.tags.filter((t): t is string => typeof t === 'string')
        : undefined;

      if (!insight) {
        return finish(
          { ok: false, error: 'insight 不能为空' },
          { status: 'error', summary: '缺少长期记忆内容 insight。' }
        );
      }

      const saved = await createMemory({
        kind,
        topic: topic || '学情记录',
        insight,
        tags,
        enabled: true,
        sourceSessionId: ctx.sessionId
      });

      return finish(
        { ok: true, memoryId: saved.id, kind: saved.kind, content: saved.content },
        {
          status: 'success',
          summary: `已记录长期记忆「${saved.topic}」。`,
          undoAction: {
            type: 'delete_memory',
            memoryId: saved.id,
            topic: saved.topic
          },
          viewAction: { type: 'open_tab', tab: 'memory', label: '查看记忆' }
        }
      );
    }

    if (toolName === 'install_declarative_plugin') {
      const rawJson =
        typeof args.pluginJson === 'string'
          ? args.pluginJson
          : args.plugin && typeof args.plugin === 'object'
            ? JSON.stringify(args.plugin, null, 2)
            : '';
      if (!rawJson.trim()) {
        return finish(
          { ok: false, error: '缺少 pluginJson 字符串参数。' },
          { status: 'error', summary: '缺少声明式插件 JSON 内容。' }
        );
      }

      const limits = getQuotaLimits(ctx.searchConfig.quotaTier);
      const checked = validateImportableDeclarativePluginJson(rawJson, {
        maxBytes: limits.maxPluginJsonBytes,
        maxWidgetBytes: limits.maxAiWidgetJsonBytes,
        source: 'ai'
      });
      if (!checked.ok) {
        return finish(
          { ok: false, error: checked.error },
          { status: 'error', summary: checked.error }
        );
      }

      const byteSize = new TextEncoder().encode(rawJson).byteLength;
      const fromWebSearch = ctx.usedWebSearch === true ? true : undefined;
      return finish(
        {
          ok: true,
          awaitingUserConfirm: true,
          pluginId: checked.plugin.id,
          pluginType: checked.plugin.type,
          name: checked.plugin.name,
          ...(fromWebSearch ? { fromWebSearch: true } : {})
        },
        {
          status: 'pending_confirm',
          summary:
            checked.plugin.type === 'widget'
              ? `沙箱组件「${checked.plugin.name}」已通过基础安全校验，等待你审查源码并确认安装。`
              : `插件「${checked.plugin.name}」已通过安全校验，等待你确认安装。`,
          pendingInstall: {
            pluginId: checked.plugin.id,
            pluginType: checked.plugin.type,
            name: checked.plugin.name,
            description: checked.plugin.description,
            rawJson,
            byteSize,
            previewPlugin: checked.plugin,
            fromWebSearch,
            status: 'pending'
          }
        }
      );
    }

    if (toolName === 'render_interactive_widget') {
      const widgetId =
        typeof args.widgetId === 'string' ? args.widgetId.trim() : '';
      if (!widgetId) {
        return finish(
          { ok: false, error: 'widgetId 不能为空' },
          { status: 'error', summary: '缺少组件标识 widgetId。' }
        );
      }

      if (RETIRED_BUILTIN_WIDGET_IDS.has(widgetId)) {
        return finish(
          {
            ok: false,
            error: `内置组件 "${widgetId}" 已下线，请改用函数图像探索器或分屏交互 Canvas。`
          },
          {
            status: 'error',
            summary: `组件 "${widgetId}" 已下线，无法再调用。`
          }
        );
      }

      const allPlugins = await listDeclarativePlugins();
      const { enabledWidgets } = expandActivePlugins(allPlugins);
      const target = enabledWidgets.find((w) => w.id === widgetId);
      if (!target) {
        const availableIds = enabledWidgets.map((w) => ({
          id: w.id,
          name: w.name
        }));
        return finish(
          {
            ok: false,
            error: `组件 "${widgetId}" 未安装或已停用。`,
            availableWidgets: availableIds
          },
          {
            status: 'error',
            summary: `未找到启用的组件 "${widgetId}"（当前可用：${availableIds.map((a) => a.id).join(', ') || '无'}）。`
          }
        );
      }

      let safeProps: Record<string, unknown> | undefined;
      if (args.props !== undefined) {
        let parsedProps: unknown = args.props;
        if (typeof parsedProps === 'string') {
          const trimmedProps = parsedProps.trim();
          if (trimmedProps) {
            try {
              parsedProps = JSON.parse(trimmedProps);
            } catch {
              return finish(
                { ok: false, error: 'props JSON 字符串解析失败，必须是合法 JSON 对象。' },
                { status: 'error', summary: '组件参数 props JSON 解析失败。' }
              );
            }
          } else {
            parsedProps = undefined;
          }
        }
        if (parsedProps !== undefined) {
          if (
            !parsedProps ||
            typeof parsedProps !== 'object' ||
            Array.isArray(parsedProps)
          ) {
            return finish(
              { ok: false, error: 'props 必须是 JSON 对象。' },
              { status: 'error', summary: '组件参数 props 必须是对象。' }
            );
          }
          if (containsForbiddenKeysOrDeepNesting(parsedProps)) {
            return finish(
              {
                ok: false,
                error: '安全校验拦截：props 包含保留键或嵌套层级过深。'
              },
              {
                status: 'error',
                summary: '组件参数 props 未通过原型污染安全检查。'
              }
            );
          }
          const propsBytes = new TextEncoder().encode(
            JSON.stringify(parsedProps)
          ).byteLength;
          if (propsBytes > MAX_WIDGET_DEFAULT_PROPS_BYTES) {
            return finish(
              {
                ok: false,
                error: `props 体积超出上限（${propsBytes} > ${MAX_WIDGET_DEFAULT_PROPS_BYTES} 字节）。`
              },
              {
                status: 'error',
                summary: `组件参数 props 超出 2 KB 上限（${propsBytes} 字节）。`
              }
            );
          }
          safeProps = parsedProps as Record<string, unknown>;
        }
      }

      const title =
        typeof args.title === 'string' && args.title.trim()
          ? args.title.trim().slice(0, 60)
          : target.name;
      const instanceKey = `${ctx.sessionId}_${traceId}`;
      markWidgetFreshlyInvoked(instanceKey);

      return finish(
        {
          ok: true,
          rendered: true,
          widgetId: target.id,
          title,
          instanceKey,
          builtin: Boolean(target.builtin)
        },
        {
          status: 'success',
          summary: target.builtin
            ? `已呼出官方沙箱组件「${title}」（可在下方直接交互）。`
            : `已挂载第三方沙箱组件「${title}」（出于安全默认待你点击运行）。`,
          widgetRender: {
            widgetId: target.id,
            title,
            props: safeProps,
            instanceKey
          }
        }
      );
    }

    if (toolName === 'render_canvas_artifact') {
      const title =
        typeof args.title === 'string' && args.title.trim()
          ? args.title.trim().slice(0, 60)
          : '交互式数学 Canvas';
      const html = typeof args.html === 'string' ? args.html : '';
      const css = typeof args.css === 'string' ? args.css : '';
      const js = typeof args.js === 'string' ? args.js : '';
      const summary =
        typeof args.summary === 'string' && args.summary.trim()
          ? args.summary.trim().slice(0, 200)
          : undefined;
      const skillName =
        typeof args.skillName === 'string' && args.skillName.trim()
          ? args.skillName.trim().slice(0, 48)
          : '数学几何可视化 Skill';
      const artifactId = generateCanvasArtifactId();
      const isOfficialDemo = false;

      if (!html.trim()) {
        return finish(
          { ok: false, error: 'html 片段不能为空' },
          { status: 'error', summary: 'Canvas 缺少 HTML body 片段。' }
        );
      }

      const limits = getQuotaLimits(ctx.searchConfig.quotaTier);
      const fromWebSearch = ctx.usedWebSearch === true ? true : undefined;
      const saved = await saveCanvasArtifact(
        {
          artifactId,
          title,
          html,
          css,
          js,
          summary,
          skillName,
          fromWebSearch,
          isOfficialDemo
        },
        limits.maxAiWidgetJsonBytes
      );

      if (!saved.ok) {
        return finish(
          { ok: false, error: saved.error },
          { status: 'error', summary: saved.error }
        );
      }

      const instanceKey = `canvas_${ctx.sessionId}_${traceId}`;
      return finish(
        {
          ok: true,
          artifactId: saved.record.artifactId,
          title: saved.record.title,
          byteSize: saved.record.byteSize,
          ...(fromWebSearch ? { fromWebSearch: true } : {})
        },
        {
          status: 'success',
          summary: `已生成分屏交互 Canvas「${saved.record.title}」（源码已存入本地 IndexedDB，${(saved.record.byteSize / 1024).toFixed(1)} KB）。`,
          canvasArtifact: {
            artifactId: saved.record.artifactId,
            title: saved.record.title,
            summary: saved.record.summary,
            skillName: saved.record.skillName,
            fromWebSearch,
            instanceKey,
            isOfficialDemo: isOfficialDemo ? true : undefined
          }
        }
      );
    }

    if (toolName === 'verify_math_numerically') {
      const verifyResult = verifyMathNumerically(
        args as unknown as VerifyMathInput
      );
      if (!verifyResult.ok) {
        return finish(verifyResult, {
          status: 'error',
          summary: verifyResult.summary
        });
      }
      return finish(verifyResult, {
        status: 'success',
        summary: verifyResult.summary,
        mathVerification: {
          verified: verifyResult.verified,
          mode: verifyResult.mode,
          validPoints: verifyResult.validPoints,
          maxError: verifyResult.maxError,
          computedValue: verifyResult.computedValue,
          expectedValue: verifyResult.expectedValue,
          summary: verifyResult.summary,
          samples: verifyResult.samples?.slice(0, 8)
        }
      });
    }

    return finish(
      { ok: false, error: `未知的受控工具：${toolName}` },
      { status: 'error', summary: `已拒绝未知工具调用：${toolName}` }
    );
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw err;
    }
    const msg = err instanceof Error ? err.message : '工具执行异常';
    return finish(
      { ok: false, error: msg },
      { status: 'error', summary: `执行失败：${msg}` }
    );
  }
}

/**
 * 执行工具产出物的一键撤销（清理学习笔记/抽认卡/长期记忆）
 */
export async function executeToolUndo(
  action: ToolUndoAction
): Promise<{ ok: boolean; message: string }> {
  if (action.type === 'delete_study_doc') {
    const ok = await deleteStudyDocByIdAsync(action.docId);
    return ok
      ? { ok: true, message: `已撤销并删除学习笔记${action.title ? `《${action.title}》` : ''}（已同步清理检索缓存）。` }
      : { ok: false, message: '未找到该学习笔记或已删除。' };
  }

  if (action.type === 'delete_flashcards') {
    for (const cardId of action.cardIds) {
      await deleteFlashcard(cardId);
    }
    return {
      ok: true,
      message: `已撤销并删除 ${action.cardIds.length} 张抽认卡。`
    };
  }

  if (action.type === 'delete_memory') {
    const ok = await deleteMemory(action.memoryId);
    return ok
      ? { ok: true, message: `已撤销并删除长期记忆${action.topic ? `「${action.topic}」` : ''}。` }
      : { ok: false, message: '未找到该长期记忆或已删除。' };
  }

  return { ok: false, message: '不支持的撤销操作类型。' };
}
