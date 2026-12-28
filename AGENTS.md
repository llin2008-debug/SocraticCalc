# AGENTS.md — SocraticCalc 个人维护与 AI 协作规范

你正在协助仓库维护者持续迭代 **SocraticCalc（理工科数理防剧透解题、交互画布与真题复盘助手）**，当前为个人独立维护模式（`main` 部署于 `https://socraticcalc.xyz`，个人 v3 迭代在 `v3-personal` 分支及对应 Cloudflare Pages Preview 上进行）。修改任何代码前请遵守以下工程规范。

## 1. 技术栈与架构铁律
- **核心技术栈**：Vite + React 18 + TypeScript + Tailwind CSS + `vite-plugin-pwa` + `react-markdown` + `remark-math` + `rehype-katex` + `katex` + `lucide-react` + `dexie` + `pdfjs-dist` + `mathlive`。
- **首屏与懒加载红线**：`pdfjs-dist`、`mathlive`、`ChatWorkspace` 等重型模块严禁静态打入首屏入口包，必须动态 `import()` 按需加载；`pdfjs-dist` 使用本地 Worker 不请求外部 CDN；`mathlive` 仅使用本地 `.woff2` 字体并关闭音效；引入任何新 npm 依赖前必须先说明理由并获确认。
- **Local-First 与云端边界**：
  - 严禁切换为 Next.js 或引入重型后端框架、LangChain、向量数据库、需 C++ 编译的本地分词包（如 `nodejieba`）。
  - 业务数据默认驻留浏览器 IndexedDB（Dexie）与必要 `localStorage` 镜像；云端仅允许无状态接口中转与**客户端端到端加密（Web Crypto AES-256-GCM，先 gzip 后加密）密文跨端同步**（Cloudflare Pages Functions + D1）。服务端仅存密文与单次轻量 `SHA-256(authToken)`（严禁在 Cloudflare Functions 跑高迭代 `PBKDF2` 防 10ms CPU 超时），`push` 须由服务端原子递增 `seq`，删除预置/内置记录须同步写入 tombstone（并在远端应用层忽略对应精确 ID）防多端同步复活；服务端严禁落盘明文学习数据、API Key 或整本大体积 PDF。
- **本地与云端统一接口中转**：
  - 线上通过 Cloudflare Pages Functions（`functions/api/chat.ts`、`functions/api/search.ts`）无状态转发 OpenAI 兼容请求（按需透传 `tools`/`tool_choice`/`tool_calls`/`role: 'tool'`）与联网搜索（严格 SSRF 白名单；BYOK 10s 超时；开放源 4s 兜底返回 `200 OK`）。
  - 本地 `vite.config.ts` 中间件必须与线上 `/api/chat`、`/api/search` 保持一致行为，确保 `npm install && npm run dev` 离线/免 Key 开箱可跑。
- **端侧能力隔离层**：
  - 禁止在 UI 组件里直接 `fetch` 大模型或散落 `a.download`；请求统一收口于 `src/services/llm.ts` 与 `src/services/apiEndpoint.ts`，导出统一收口于 `src/services/{exportHtml,fileExport,exportMarkdown}.ts`。

## 2. 全仓维护与核心数据契约
- **全仓可维护**：已从课程双人协作转为单人维护，不再区分成员 A/B 目录限制，可跨模块重构。
- **核心数据契约保护**：修改 `src/types/{rag,mistake,settings}.ts` 或升级 Dexie `SCHEMA_VERSION` 前必须先说明影响面，并同步更新版本迁移逻辑、`src/lib/db/backup.ts` 备份恢复兼容性及对应单元测试，严禁破坏已有本地数据。

## 3. 核心业务、交互与安全红线
- **防密钥泄漏**：严禁在任何源码、日志、备份文件或示例中写入真实 API Key；`.env*` 必须位于 `.gitignore`。
- **防剧透核心铁律（AC-2）**：自定义语气、Gem、声明式 `skill` 插件与学案归档入 RAG（强制 `includeSolutions: false` 剥离完整解析）均不得覆盖防剧透硬锁。
- **公式与矩阵渲染保护**：统一使用 `react-markdown` + `remark-math` + `rehype-katex`，保护矩阵双反斜杠 `\\` 与绝对值竖线不被 Markdown/表格解析误拆；`.katex-display` 保持独立横向滚动防止 375px 窄屏裁切。
- **模型 JSON 容错**：解析结构化 JSON 前先剥离 Markdown 代码块包裹并用 `try/catch` 兜底提供重试入口，严禁未捕获异常导致白屏。
- **三档离线学案与打印**：题量严格分 `compact` / `standard` / `intensive` 三档；导出离线单文件 HTML 必须内嵌全套本地 KaTeX 字体（零外链）、含 `@media print` 与 `break-inside: avoid;`。
- **伪向量 RAG**：中文分词统一使用浏览器原生 `Intl.Segmenter('zh-CN', { granularity: 'word' })`，切片保护数学公式块完整。
- **插件与 Canvas 沙箱**：严禁在宿主上下文执行第三方或 AI 生成脚本；动态 `widget` / Canvas 仅允许在无同源权限的 `<iframe sandbox="allow-scripts">` + 严格 CSP 中运行，AI 生成组件默认「点击运行」，`toolTrace` 仅存轻量元数据不存源码。
- **Personal Agent 与考前禁读锁**：受控工具集收敛在 **12 个以内**；严格区分 L0/L1 只读、L2 可撤销变更、L3 高危删除（默认走输入框上方底部确认栏，仅显式开启「完全权限」时自动执行）。严禁为 Agent 提供修改或解除 `exam_locks` 考前禁读锁的工具，且 RAG、会话读取、错题本、历史学案与全局上下文全链路必须物理过滤/脱敏已锁真题卷。
- **OpenAI 兼容层与思考模型红线**：
  - 流式并行 `tool_calls` 归并须优先按非空 `id` 分槽并加「`arguments` 已开始后再遇新 `function.name` 自动拆槽」守卫，避免 Gemini 省略 `index` 或重复 `index: 0` 导致工具名/参数拼接。
  - 多轮工具调用必须原样保留并透传 `tool_calls[].extra_content`（含 Gemini `google.thought_signature`）与消息级 `extra_content`；第 2 轮及以后（`messages` 已含 `tool_calls`/`role: 'tool'`）遇 400 严禁剥离 `tools` 重试，须直接透传真实报错。
  - 所有工具 JSON Schema 必须严格符合 OpenAPI 3.0（单字符串 `type`、无空 `object`、数组必有 `items`）；多态入参（如数值/表达式/矩阵/JSON 对象）在 Schema 声明为 `type: 'string'`，执行层同时兼容字符串与原生值。
  - 后台轻量模型请求（标题提炼、上下文摘要等）严禁使用过小 `maxTokens`（如 120~360）搭配 `reasoningEffort: null`，防止思考模型内部推理耗尽预算返回空串；应显式设 `reasoningEffort: 'low'`、`maxTokens >= 2048`，并为空白、`finish_reason: "length"` 截断与超时提供确定性本地兜底。
  - Agent 出站历史须过滤空白与纯失败占位回复（如 `执行受阻：...`）并合并相邻同角色消息（仅改出站副本，不改本地 UI 记录）。
- **浏览器 DOM 与 LaTeX 正则微坑防护**：
  - `<input type="file">` 回调必须在清空 `e.target.value = ''` **之前**用 `Array.from(e.target.files ?? [])` 拷贝静态数组，防止 Chromium/Edge 实时 `FileList` 瞬间归零。
  - 匹配 `\int`、`\lim`、`\Gamma` 等 LaTeX 命令严禁使用 `\b`（JS 中 `_` 属 `\w` 会导致 `\int_0^1` 漏配），须统一使用 `(?![a-zA-Z])`。
- **移动端与 PWA 体验**：375px 竖屏优先；底部输入栏预留 `env(safe-area-inset-bottom)`；移动端禁用切页自动 `.focus()` 防止反复弹软键盘（统一走 `mobileFocusGuard.ts`）；PWA 返回守卫依赖真实触屏 User Activation 补压；PWA 更新保持 `registerType: 'prompt'` 提示条机制。

## 4. 视觉与排版规范
- **统一暖纸书卷语义主题**：全站基于 RGB CSS 变量语义色类（`bg-frame`、`bg-canvas`、`bg-surface`、`.sc-content-card`、`text-ink`、`text-muted`、`border-ink/10`、`bg-accent`、`hover:bg-accent-hover`、`bg-accent-soft`）构建深浅主题，禁止硬编码 `bg-white`、`bg-slate-*`、`indigo-*`。
- **克制功能色**：仅在通过/演示用 `emerald`、错误/删除用 `rose`、警告/提示用 `amber`；白底扫描题图仅柔化边框，严禁使用反色滤镜。
- **数学排版**：含公式正文保持 `leading-7` 行距，宽矩阵滚动区提供清晰的溢出边界过渡。
- **多行截断保护**：严禁在带纵向内边距（`py-*` / `p-*`）的元素上直接叠加 `line-clamp-*`（会导致下一行渗入底部 padding 被腰斩）；必须外层容器承载内边距、内层无垂直 padding 文本块承载 `line-clamp-*`，并视需要提供展开入口。

## 5. 开发与验收工作流
- **先方案后代码**：新建模块或改动超过 2 个文件前，先给出简明变更清单与设计思路，确认后再动代码。
- **分支与云端配置保护**：课程基线提交窗口期内（或未获明确合并指令前），所有 v3 个人化开发严格仅在 `v3-personal` 分支进行，严禁触碰 `main` 与里程碑标签 `v2.1-course-submission`；严禁在仓库新增或修改 `wrangler.toml` / `wrangler.jsonc`，避免覆盖 Cloudflare Pages 控制台绑定。
- **提交前必检**：每次改动后必须运行 `npm test`、`npm run typecheck`、`npm run build` 确保 0 错误、全部单测通过。
- **交付说明**：每次修改完成后简洁说明：(1) 改动文件清单；(2) 设计思路或根因；(3) 手动复测步骤与建议 Commit 信息。
