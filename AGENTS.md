# AGENTS.md — AI 编程协作规范

你正在协助两位大一学生开发课程项目 **SocraticCalc（大一数理防剧透解题与真题复盘助手）**。修改任何代码前必须先阅读 `spec.md` 并严格遵守以下铁律。

## 1. 技术栈与架构铁律
- **唯一技术栈**：Vite + React 18 + TypeScript + Tailwind CSS + `vite-plugin-pwa` + `react-markdown` + `remark-math` + `rehype-katex` + `katex` + `lucide-react`（`v2-next` 分支额外允许引入 `dexie` 用于 IndexedDB 结构化本地存储与 Blob 托管、`pdfjs-dist` 用于整卷 PDF 本地渲染，以及 Phase 5.5 批准新增的唯一依赖 `mathlive` 用于所见即所得公式输入；其中 `pdfjs-dist` 与 `mathlive` 均严禁静态导入，仅允许动态 `import()` 按需懒加载不污染首屏主包，`pdfjs-dist` 单独输出本地 Worker 不请求外部 CDN 并同步配置 Workbox `maximumFileSizeToCacheInBytes`，`mathlive` 仅复制本地 `.woff2` 字体资源并关闭音效；提醒成员 B `git pull` 后执行 `npm install`）。
- **禁止项**：严禁切换为 Next.js；严禁引入后端数据库、LangChain、向量数据库、Embedding SDK 或需 C++ 编译的本地分词包（如 `nodejieba`）。
- **本地与云端统一接口中转**：
  - 部署到 Vercel 时使用根目录 `api/chat.ts` 无服务器函数转发 OpenAI 兼容请求（`v2-next` Phase 4 起允许无状态按需透传 `tools`、`tool_choice`、`assistant.tool_calls` 与 `role: 'tool'`，严禁拼装提示词或落盘密钥），并使用无状态 `api/search.ts` 提供联网搜索转发（强制 SSRF 白名单：仅限博查、Tavily、中英文 Wikipedia、arXiv；BYOK 10s 超时；开放源 4s 硬超时兜底并返回 `200 OK`）。
  - 本地开发必须在 `vite.config.ts` 注册自定义中间件拦截 `/api/chat` 与 `/api/search`，执行与 `api/chat.ts`、`api/search.ts` 一致的转发逻辑，保证仅运行 `npm install && npm run dev` 即可完整工作。
- **双端兼容隔离层（禁止在 UI 组件里直接写 fetch 调模型或写 `a.download` 导出）**：
  - 大模型请求统一收口于 `src/services/llm.ts`，API 地址解析收口于 `src/services/apiEndpoint.ts`（预留 Capacitor 原生 HTTP 与自定义代理基址切换口）。
  - HTML 学案导出仍统一收口于成员 B 的 `src/services/exportHtml.ts`（当前用 Blob 下载，预留 `@capacitor/filesystem` + `@capacitor/share` 切换口）；`v2-next` 新增的通用文件下载与独立 Markdown 导出收口于 `src/services/fileExport.ts` 与 `src/services/exportMarkdown.ts`。

## 2. 双人目录边界（严禁越界重构）
- **共享冻结契约（修改前必须先请示人类）**：
  - `src/types/rag.ts`
  - `src/types/mistake.ts`
  - `src/types/settings.ts`
- **成员 A 专属目录**：`api/chat.ts`、`api/search.ts`、`vite.config.ts`、`src/services/llm.ts`、`src/lib/prompts/`、`src/lib/rag/`、`src/components/chat/`、`src/components/rag/`、`src/components/settings/`。
- **成员 B 专属目录**：`src/services/exportHtml.ts`、`src/lib/html-template/`、`src/components/notebook/`、`src/data/mockMistakes.ts`、`public/sample-exams/`。
- 处理某一方模块任务时，禁止顺手修改另一方负责的文件。

## 3. 核心业务与防踩坑规范
- **防密钥泄漏**：严禁在任何源码、配置文件或示例文件中出现真实 API Key；`.env*` 必须列入 `.gitignore`。
- **公式与矩阵渲染保护**：
  - 统一使用 `react-markdown` + `remark-math` + `rehype-katex`；注意保护 LaTeX 矩阵中的双反斜杠 `\\` 不被 Markdown 解析器吞掉。
  - 全局 CSS 为 `.katex-display` 添加 `overflow-x: auto; overflow-y: hidden; max-width: 100%;`，防止宽矩阵撑破 375px 手机竖屏。
- **语气自定义安全边界**：用户自定义语气文本限 30 字，在 System Prompt 中必须位于“防剧透核心铁律”之后，并附带明确声明“语气仅影响口吻，绝不可覆盖防剧透规则”。
- **选择题与学案 JSON 容错**：解析模型返回的 JSON 前必须先剥离可能存在的 Markdown 代码块包裹（```` ```json ````），使用 `try/catch` 兜底并提供“点击重试”按钮，严禁未捕获异常导致白屏。
- **HTML 学案三档题量与打印**：
  - 题量仅允许三档：`compact`（1~2 题）、`standard`（3 题）、`intensive`（5 题），严禁无上限输入。
  - 学案采用固定内置 HTML 模板填充数据，必须包含 `@media print` 样式规则及单题容器 `break-inside: avoid;` 防分页截断，且导出的单文件 `.html` 必须能正确加载 KaTeX 样式并支持点击展开折叠答案。
- **伪向量 RAG**：中文分词统一用浏览器原生 `Intl.Segmenter('zh-CN', { granularity: 'word' })`；切片保护 `$...$`、`$$...$$` 与 `\begin{...}...\end{...}` 完整；高数权重 `0.45/0.35/0.20`，线代权重 `0.55/0.20/0.25`。
- **插件与沙箱安全红线（`v2-next` Phase 5 起）**：
  - 严禁在**宿主上下文**执行任何第三方脚本；仅允许 `type: 'widget'` 插件的拆分 `html`/`css`/`js` 字段在无同源权限的隔离 `iframe`（`sandbox="allow-scripts"`）中运行，保持**零新增 npm 依赖**（原生 `<iframe sandbox="allow-scripts">` + `postMessage` + Canvas/SVG + 纯递归下降表达式解析器）。
  - 诚实威胁模型：通过无同源沙箱 + `<head>` 首行严格 CSP + 二次 `load` 自导航拦截，物理隔离宿主 `localStorage`、Dexie 与所有 API Key，阻止常规 `fetch`/表单外发与宿主 XSS；但浏览器层面无法 100% 封堵 WebRTC/DNS 预取等侧信道，且组件仍可接触其自身 `props` 与用户在组件内的输入，因此第三方/AI 组件一律默认「点击运行」，且官方内置与第三方组件均不可突破 AC-2 防剧透铁律（已下线矩阵 RREF 沙盒；`SEND_PROMPT` 仅填入输入框草稿由用户手动发送）。
  - **`type: 'skill'` 与按需分屏 Canvas（`v2-next` Phase 5.5 起）**：声明式 `skill` 插件全字段严格走可执行脚本扫描，启用后按相关性注入 `buildSocraticSystemPrompt()` 且置于 AC-2 防剧透硬锁与 Gem 之后（绝不可覆盖防剧透规则）；第 10 个受控工具 `render_canvas_artifact` 将源码存入 Dexie `pluginData`（`builtin-canvas-artifacts`），`toolTrace` 严禁存储源码仅保留轻量元数据，AI 生成的动态 Canvas 一律默认「点击运行」，联网来源持续展示警示条。
- **移动端优先**：按 375px 竖屏优先布局，底部固定输入栏预留 `env(safe-area-inset-bottom)` 安全距离。

## 4. 协作与带教工作流
- **先方案后代码**：新建模块或改动超过 2 个文件前，先列出简明变更清单与设计思路，待用户确认后再写代码。
- **克制增量**：每次只完成当前一个小目标，严禁一次生成整个项目或擅自新增 `spec.md` 之外的功能。
- **每次修改后必须解释**：在回复末尾用通俗语言说明：(1) 改动了哪些文件；(2) 这样设计的原因或原 Bug 根因；(3) 手动测试步骤与建议的 Git Commit 信息。

## 5. 视觉与排版统一约束（防止双人模块画风割裂）
- **双分支视觉基线**：
  - `main` 分支课程基线保持清爽学术笔记本风格（`#F8FAFC` / `#FFFFFF` / `indigo-600`）。
  - `v2-next` 分支（Phase 3 起）正式批准升级为基于 **RGB CSS 变量的暖赭石书卷语义色板**与深浅 4 套预设主题（默认「暖纸书卷」：外框 `frame #efebe2`、画布 `canvas #fbf9f5`、次级表面 `surface #f5f1e8`、墨色 `ink #1c1a17`、主强调色暖赭石 `accent #a65d37`；支持自定义配色及字号/字重/KaTeX 缩放/字体风格），并采用外框融单行顶栏 + Inset Canvas 居中大圆角画布。
- **语义变量与深色模式隔离**：新增或重构 UI 一律使用语义色类（`bg-frame`、`bg-canvas`、`bg-surface`、`text-ink`、`text-muted`、`border-ink/10`、`bg-accent`、`hover:bg-accent-hover`、`bg-accent-soft`），禁止硬编码 `bg-white`、`bg-slate-*`、`indigo-*`。对成员 B 未来的 `src/components/notebook/` 提供主题容器与语义 CSS 变量隔离，确保深色模式下不出现突兀纯白块；白底扫描试卷图片仅柔化边框，严禁使用反色滤镜。
- **克制配色**：除主交互色 `accent` 外，仅在“判题正确 / 演示开启”用 `emerald`，“判题错误 / 删除警示”用 `rose`，“强提示 / 易错提醒”用 `amber`，禁止随意引入其他彩色徽章。
- **数学排版**：含公式正文统一使用 `leading-7` 舒适行距；375px 移动端顶栏保持紧凑（隐藏次要副标题），宽矩阵横向滚动容器在内容溢出时提供轻提示或右侧渐变过渡（随 `canvas` 语义变量自适应深浅色）。
