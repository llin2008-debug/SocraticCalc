# SocraticCalc（`v2-next`）工程报告素材包

> 本文档所有数字、commit hash、包体积与巡检结果均采集自 `v2-next` 分支实测命令（基准提交 `4ff723f` + Post-Trial v2.1 Batch 3 收口变更），线上部署地址：<https://socraticcalc.xyz>（Cloudflare Pages + Pages Functions），零编造、零估算，可直接用于撰写 BG4L0070 课程开发报告（≤5 页 PDF）与答辩 PPT（≤10 页）。

---

## 1. 架构与安全边界速览

### 1.1 技术栈与依赖控制

- **唯一核心技术栈**：Vite 6.4.1 + React 18.3.1 + TypeScript 5.8.3 + Tailwind CSS 3.4.17 + `vite-plugin-pwa` 2.0.0 + `react-markdown` 10.1.0 + `remark-math` 6.0.0 + `rehype-katex` 7.0.1 + `katex` 0.16.22 + `lucide-react` 1.91.0。
- **阶段获批新增依赖（共 3 项，均严控体积与懒加载边界）**：
  - `dexie` (`^4.4.7`)：IndexedDB 结构化本地存储与图片 Blob 托管；
  - `pdfjs-dist` (`^6.5.438`)：仅动态 `import()` 懒加载整卷 PDF 本地渲染，单独输出本地 `pdf.worker.min-*.mjs`（零外部 CDN 请求）；
  - `mathlive` (`^0.111.4`)：仅动态 `import()` 懒加载所见即所得公式编辑器，仅复制本地 **20 个** `.woff2` 字体资源并关闭音效。
- **本轮收官新增依赖**：**0 项**（`package.json` 仅扩展 `scripts.test`，全部单测使用 Node 内置 `node:test` + `node:assert/strict` + `tests/ts-loader.mjs`）。
- **明确禁用项**：未引入 Next.js、后端数据库、LangChain、向量数据库、Embedding SDK 或 C++ 编译型本地分词包。

### 1.2 本地存储架构：Dexie 9 表（`SCHEMA_VERSION = 1`）

`src/lib/db/database.ts`（库名 `SocraticCalcDB`，版本恒定 `1`）：

| 表名 | 索引设计 | 用途 |
| :--- | :--- | :--- |
| `sessions` | `id, updatedAt, examSetId, questionId` | 对话会话、归档状态、工具时间线 `toolTrace` |
| `assets` | `id, sessionId, questionId, mimeType, createdAt` | 粘贴/上传/裁题图片 Blob |
| `examSets` | `id, course, updatedAt` | 整套期末真题卷元信息 |
| `questions` | `id, examSetId, order, status, sessionId` | 框选切题后的单题记录与刷题状态 |
| `ragDocs` | `id, enabled, updatedAt` | Markdown 真题库切片与启用状态 |
| `mistakes` | `id, createdAt, mastered` | 错题本记录（与成员 B `socraticcalc_mistakes_v1` 双写桥接） |
| `memories` | `id, updatedAt` | 结构化长期学情记忆 |
| `declarativePlugins` | `id, type, enabled, updatedAt` | 声明式插件（`gem` / `theme` / `symbol-pack` / `widget` / `bundle` / `skill`） |
| `pluginData` | `[pluginId+key], pluginId, updatedAt` | 插件独立 KV 空间（抽认卡、AI Canvas 源码与组件状态） |

### 1.3 冻结契约与双人目录边界

- **共享冻结契约（0 修改）**：`src/types/rag.ts`、`src/types/mistake.ts`、`src/types/settings.ts`。
- **成员 A 专属**：`api/chat.ts`、`api/search.ts`、`functions/api/`、`vite.config.ts`、`src/services/llm.ts`、`src/lib/prompts/`、`src/lib/rag/`、`src/components/chat/`、`src/components/rag/`、`src/components/settings/`（及 `v2-next` 底座、Agent、插件、Canvas、今日主页与创造工坊）。
- **成员 B 专属（Batch 3 经用户授权统一收口）**：`src/components/notebook/NotebookView.tsx`（视觉语言统一、移除重复演示徽标、接入 4 主题语义令牌）、`src/lib/html-template/renderStudyGuide.ts` 与 `src/lib/html-template/studyGuide.css`（响应式 `.rtable` 卡片表格、`data-label`、公式左对齐防裁切与打印恢复规则）；`src/services/exportHtml.ts`、`src/data/mockMistakes.ts`、`public/sample-exams/` 保持原样。

### 1.4 代理、密钥与沙箱安全门禁

- **双端无状态中转**：`api/chat.ts` 与 `vite.config.ts` 开发中间件一致实现无状态 OpenAI 兼容透传（按需透传 `tools` / `tool_choice` / `assistant.tool_calls` / `role: 'tool'`，不拼提示词、不落盘密钥）。
- **SSRF 白名单联网搜索（`api/search.ts`）**：仅限博查、Tavily、中英文 Wikipedia、arXiv（与 OpenAlex 回退）；BYOK 10s 超时，开放源 4s 硬超时兜底并返回 `200 OK`。
- **密钥零泄露**：源码与仓库无 `.env`；`sanitizeErrorText` 自动脱敏 `Bearer ...` / `sk-...` / `AIza...`；`buildFullBackupPayload` / `sanitizeSettingsForBackup` 强制剔除 `apiKey`、`bochaApiKey`、`tavilyApiKey`（已由 `tests/securityAndLearning.test.ts` 自动化断言验证）。
- **插件与 Canvas 隔离沙箱**：
  - 宿主上下文**严禁执行**任何第三方脚本；`widget` 与 AI Canvas 均运行在 `<iframe sandbox="allow-scripts">`（无同源权限）中。
  - 首行严格 CSP：`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; form-action 'none'; base-uri 'none'; frame-src 'none';`。
  - `validateWidgetHtmlFragment`（本轮补齐 `<script>` 拦截）拦截 `<script>`、`<!doctype>`、`<html>`、`<head>`、`<body>`、`<meta http-equiv="refresh">`、`<base>`；非豁免字段严扫可执行片段与 `__proto__` / `constructor` / `prototype` 原型污染键；UTF-8 字节上限二段式校验，拦截伪造 `builtin: true` 与 `builtin-` 保留前缀。
  - **诚实威胁模型**：物理隔离宿主 `localStorage`、Dexie 与 API Key，但浏览器层面无法 100% 封堵侧信道，因此 AI/第三方组件一律默认「点击运行」，且不可突破 AC-2 防剧透铁律。
- **顶层容错救生舱**：新增 `src/components/common/AppErrorBoundary.tsx` 包裹根应用，捕获渲染异常时提供「重新加载页面」、脱敏「导出本地数据备份（JSON）」与可折叠错误详情；`src/services/llm.ts` 新增 `formatLlmErrorMessage` 人话化映射 `401/403`、`402`、`404`、`429`、`5xx`、超时与断网。

---

## 2. 双人 Git 协作轨迹

### 2.1 提交统计（`git shortlog -sn --all`，本轮提交前总计 61 次 commit）

| 作者标识 | 归属角色 | Commit 数 | 说明 |
| :--- | :--- | ---: | :--- |
| `lin` | 成员 A | 57 | 本地开发主提交 |
| `Llin8179` | 成员 A | 2 | GitHub 网页端审核合并 PR #1 / PR #2 |
| `Yangttyy123` | 成员 B | 2 | 错题本与离线学案工坊、切 Tab 会话保活修复 |

### 2.2 关键里程碑 Commit 时间线

| 日期 | Commit | 作者 | 里程碑内容 |
| :--- | :--- | :--- | :--- |
| 2026-12-13 | `ab2a0ac` | `lin` | 初始化骨架、冻结契约、`/api/chat` 代理与 KaTeX 自检 |
| 2026-12-13 | `2f21dd4` | `lin` | 本地 `AppSettings` 持久化、`SettingsModal` 与兼容推理模型的连通性测试 |
| 2026-12-13 | `4db8296` | `lin` | 前端 `Intl.Segmenter` 伪向量 RAG 引擎、真题库页与对话溯源集成 |
| 2026-12-14 | `7262ecc` | `lin` | SSE 流式输出、停止生成、半截 KaTeX 容错与移动端 UX 打磨 |
| 2026-12-18 | `fe0277e` | `lin` | Phase 1：Dexie 底座、水合锁、错题双写桥、API 地址抽象与脱敏 JSON 备份 |
| 2026-12-18 | `95c92ad` | `lin` | Phase 2：懒加载 `pdfjs-dist` 渲染器与 PWA Workbox 预缓存治理 |
| 2026-12-18 | `56f8126` | `lin` | Phase 3：暖赭石 RGB 语义色板、防 FOUC 首帧脚本、Inset Canvas 与个性化弹层 |
| 2026-12-19 | `e00f739` | `lin` | Phase 4：上下文压缩器、Tool-Calling 循环与 8 个受控 Agent 工具 |
| 2026-12-19 | `959e945` | `lin` | Phase 5：无同源沙箱 iframe 宿主、`srcdoc` 构建器与 `SocraticWidgetBridge v1` |
| 2026-12-19 | `9078499` | `lin` | Phase 5.5：下线矩阵 RREF 沙盒、新增声明式 Skill、`render_canvas_artifact` 与分屏 Canvas |
| 2026-12-20 | `4067987` | `lin` | 提示词自动分流优化、零依赖 GFM 表格渲染、MathLive 预览与创造工坊打磨 |
| 2026-12-20 | `aa389a8` | `Llin8179` | **Merge PR #1**（合并成员 B `a1a7f98`：错题本、示例真题与离线可打印 HTML 学案） |
| 2026-12-20 | `c292752` | `lin` | 拆分 `vendor-react` / `vendor-markdown` `manualChunks` 并新增发布版 README |
| 2026-12-20 | `8740fe2` | `lin` | 滞后增量上下文压缩、手写无 `eval` AST 数值验算器与首批 18 条 `node:test` 单测 |
| 2026-12-20 | `b46e72c` | `Llin8179` | **Merge PR #2**（合并成员 B `1530bc9`：切 Tab 保持会话常驻不中断） |
| 2026-12-20 | `42c7a92` | `lin` | 切离 Tab 自动收起瞬态浮层与 MathLive 键盘，切回恢复滚动位置 |
| 2026-12-20 | `de7f19e` | `lin` | 本地中文定理索引（50~65 条）、OpenAlex 学术搜索回退、图片粘贴压缩与重发/编辑 UX |
| 2026-12-20 | `9ed9c9a` | `lin` | 官方高数泰勒展开逐阶逼近分屏 Canvas 演示与 2×2 空白页引导卡优化 |
| 2026-12-21 | `3e2a4b1` | `lin` | 新增 Cloudflare Pages Functions（`functions/api/chat.ts` & `search.ts`），部署至 `https://socraticcalc.xyz` |
| 2026-12-24 | `5d26d9c` | `lin` | **Post-Trial v2.1 Batch 1**：双风格 4 主题体系、`BrandLogo`、纯 CSS 动效、空会话启动去重与设置弹窗精简 |
| 2026-12-24 | `4ff723f` | `lin` | **Post-Trial v2.1 Batch 2**：今日主页、题型速通 Gem、线代 MathLive 标签、推理折叠面板、AI 试卷切题与行列式验算 |
| 2026-12-24 | Batch 3 | `lin` | **Post-Trial v2.1 Batch 3（收口）**：错题本紧凑工具栏与 4 主题统一、学案响应式卡片表格与公式左防裁切、57/57 单测与终版截图/文档同步 |

### 2.3 Post-Trial v2.1 试测迭代汇总（Batch 1–3）

| 批次 | 基准 Commit | 核心改进 | 关键验收指标 |
| :--- | :--- | :--- | :--- |
| **Batch 1** | `5d26d9c` | 双风格 4 预设主题（`parchment-light/dark`、`crisp-light/dark`）、`BrandLogo`、轻量纯 CSS 展开动效（`.sc-popover-enter` / `.sc-collapse`）、空会话启动去重、设置页瘦身 | 旧主题平滑迁移；首帧防 FOUC |
| **Batch 2** | `4ff723f` | 新增 `AgentHomeView` 今日主页、题型速通 Gem、MathLive 线性代数标签（2×2 & 3×3 矩阵/行列式）、`<think>` 推理折叠面板、AI 试卷切题与回退、RAG 同义词归一化、`matrix_det` 行列式验算；同期上线 `https://socraticcalc.xyz` | CF Functions 无 Node 依赖、SSRF 白名单、`54/54` 单测通过 |
| **Batch 3** | 收口批 | 错题本去除巨型装饰 Hero 与重复「演示开 · 免 API Key」徽标、全面对齐 4 主题语义令牌；学案预览与离线 HTML 引入 `.tbl-wrap` / `.rtable` / `data-label`、680px 窄屏自动卡片堆叠、公式左对齐防裁切与打印恢复表格；修复 `gfmTable.ts` 单行 `$$|x|$$` 边界并扩充单测 | **`57/57` 单测全绿、23/23 CDP 断言 0 溢出 0 报错、`375×812` 学案表格 `display: block` 且 0 左裁切** |

---

## 3. 人机协作深度案例索引（6 个真实案例）

### 案例 1：防剧透路由与纯概念/解题自动意图分流
- **背景**：接入创造工坊与分屏 Canvas 后，同一助教既要严守 AC-2“具体解题不剧透”，又要在纯概念讲解与方法对比时直接讲透，不再每轮机械追问。
- **发现的问题**：早期提示词在所有回复末尾都要求“三段式节奏并抛出小问题”，导致概念讲解（如“正交变换法 vs 配方法”）也强制反问“那么反过来想……”，体验割裂；而学生要求“直接给答案”时仍须坚守防剧透铁律。
- **人机纠偏方案**：在 `src/lib/prompts/socratic.ts` 中收紧第 2 条铁律适用范围为“仅限具体解题/证明辅导”，显式区分三类自动意图分流（具体解题严守 AC-2 与逃生按钮协议；纯概念/对比/Canvas 讲解直接讲透并**禁止强行追问**；工具/创造指令直接执行汇报）。
- **对应 Commit / 文件**：`9078499`、`4067987`；`src/lib/prompts/socratic.ts`。

### 案例 2：`CanvasSplitPane` 双挂载与切 Tab 后会话常驻 / 浮层清理
- **背景**：分屏 Canvas 展开和跨 Tab（对话 ↔ 错题本 ↔ 真题库）切换时，需兼顾交互状态不丢失与性能不双倍渲染。
- **发现的问题**：① 同一 Canvas 在对话内嵌卡与右侧分屏同时挂载两个 `iframe` 并行跑 `requestAnimationFrame`；② 成员 B 发现切 Tab 后正在进行的对话会被卸载中断；③ 保持常驻挂载后，隐藏 Tab 下的 MathLive 浮层与瞬态弹窗仍残留屏幕或滚动条错位。
- **人机纠偏方案**：先在 `CanvasSplitPane` 修复双挂载并通过暂停内嵌预览避免双 `iframe` 并行 rAF；再通过 PR #2 合入成员 B 的常驻挂载方案，随后补充切离隐藏清理瞬态浮层、切回恢复滚动与输入框高度的逻辑。
- **对应 Commit / 文件**：`6c2fdc2`、`1530bc9`、`b46e72c`、`42c7a92`；`src/components/widgets/CanvasSplitPane.tsx`、`src/App.tsx`、`src/components/chat/ChatWorkspace.tsx`。

### 案例 3：缺失 `remark-gfm` 时零依赖实现 GFM 表格修复与公式保护
- **背景**：模型常在方法对比中输出单行粘连的 Markdown 表格（如 `| 符号 | 含义 | |---|---| | P(A) | 概率 |`），而项目遵守零新增依赖纪律未引入 `remark-gfm`。
- **发现的问题**：表格以纯文本竖线直接显示；若粗暴按 `|` 拆分换行，会误伤围栏代码块、行内代码以及 `$...$`/`$$...$$` 内的绝对值 `|x|` 与范数 `||x||`。
- **人机纠偏方案**：使用私用区占位符先屏蔽代码块与数学公式块，再按列数与分隔行正则修复粘连表格并解析表头/对齐/数据行。本轮收官进一步将纯逻辑抽离到 `src/lib/markdown/gfmTable.ts`，以 3 条 `node:test` 单测锁死代码块与 `|x|`/`||x||` 边界保护。
- **对应 Commit / 文件**：`4067987` + 本轮提交；`src/lib/markdown/gfmTable.ts`、`src/components/common/MathMarkdown.tsx`、`tests/corePureLogic.test.ts`。

### 案例 4：滞后增量上下文压缩（防每轮重复摘要 & 无损 UI 记录）
- **背景**：多轮高数/线代推导叠加长工具返回后，请求容易超出模型上下文窗口。
- **发现的问题**：若每新增 1 轮就重新对全部历史做摘要，会造成重复调用与摘要抖动；同时若直接裁剪原始消息数组，会丢失用户界面里的完整推导记录。
- **人机纠偏方案**：实现 `compactConversationHistory`：区分估算 CJK/ASCII/LaTeX Token 并计入 `systemPrompt` 与 `tools` 开销；引入滞后窗口（如 `30 -> 32 -> 34` 命中缓存零额外摘要调用）；再次越界时仅对**上次摘要 + 新挤出增量**做增量合并；失败时回退本地规则摘要保留原题与最多 5 条去重公式；全程不篡改原始消息对象。
- **对应 Commit / 文件**：`8740fe2`；`src/lib/agent/contextCompactor.ts`、`tests/contextCompactor.test.ts`。

### 案例 5：拒绝大模型“伪置信度”自评，改手写零 `eval` AST 数值验算引擎
- **背景**：需要给学生的求导、积分、方程根与恒等变形提供客观核验，防止模型顺着错误推导“一本正经地点头”。
- **发现的问题**：早期思路倾向让模型自报“置信度”，属于无依据的伪置信度；若在浏览器直接用 `eval` / `new Function` 求值又会触发安全红线。
- **人机纠偏方案**：手写零依赖词法分析 + 递归下降解析器 + AST 安全求值器 `verifyMathNumerically`，支持 `equivalence`、`derivative`、`indefinite_integral`（含 `+ C` 不变性）、`definite_integral`、`equation_root` 五种模式，并显式拦截 `process.exit`、`constructor`、`__proto__`、`eval`、`Function` 等恶意载荷。
- **对应 Commit / 文件**：`8740fe2`；`src/lib/agent/mathVerifier.ts`、`tests/mathVerifier.test.ts`。

### 案例 6：单测捕获 `ln|x|` 绝对值括号不平衡问题
- **背景**：不定积分 $\int \frac{1}{x}\,dx = \ln|x| + C$ 是大一高数最常见验算场景。
- **发现的问题**：编写 `mathVerifier` 单测时发现，若仅按普通括号匹配处理 `|...|`，`\ln|x|` 与嵌套绝对值容易出现括号不平衡或被误识别为普通运算符。
- **人机纠偏方案**：在 `src/lib/agent/mathVerifier.ts` 中新增 `replaceAbsBars()`，将 `\left|...\right|` 与单层 `|...|` 逐层规范化为 `(abs(...))`，使 `\ln|x| + C` 自然转换为 `ln(abs(x)) + C` 并通过 `indefinite_integral` 单测验证。
- **对应 Commit / 文件**：`8740fe2`；`src/lib/agent/mathVerifier.ts`（`replaceAbsBars`）、`tests/mathVerifier.test.ts`。

---

## 4. 量化交付与性能指标表

### 4.1 `manualChunks` 拆包前后主入口体积对比（真实构建实测）

| 指标 | 拆包前（`ad21ee0` / `c292752~1`） | 拆包瘦身后（`d0e3d4e` / `e3da52c`） | Post-Trial v2.1 终版（当前） | 累计变化 |
| :--- | ---: | ---: | ---: | ---: |
| 主入口 JS 文件 | `index-BRsUdrGq.js` | `index-BlusYfE6.js` / `index-DGVbtZGu.js` | `index-DVfghM9z.js` | — |
| 主入口原始体积 | `824.53 kB` | `628.94 kB` / `553.66 kB` | **`583.11 kB`** | **-241.42 kB (-29.3%)** |
| 主入口 gzip 体积 | `263.71 kB` | `204.97 kB` / `180.78 kB` | **`185.76 kB`** | **-77.95 kB (-29.6%)** |
| `vendor-react`（独立缓存） | 内联在主入口 | `143.08 kB` (gzip `45.84 kB`) | `143.08 kB` (gzip `45.84 kB`) | 独立分包 |
| `vendor-markdown`（独立缓存） | 内联在主入口 | `135.58 kB` (gzip `42.19 kB`) | `135.58 kB` (gzip `42.19 kB`) | 独立分包 |
| `vendor-katex` | `261.07 kB` (gzip `77.50 kB`) | `261.07 kB` (gzip `77.50 kB`) | `261.07 kB` (gzip `77.50 kB`) | 持平 |
| `vendor-dexie` | `99.87 kB` (gzip `32.64 kB`) | `99.69 kB` (gzip `32.61 kB`) | `99.69 kB` (gzip `32.61 kB`) | -0.18 kB |
| PWA Precache 条目 / 体积 | `69 entries` (`4977.15 KiB`) | `72` / `76 entries` (`5091.39 KiB`) | **`78 entries` (`5263.77 KiB`)** | 含 Batch 1–3、个人 Agent 与全站视觉统一 |

> 注：拆包前构建通过只读临时 `git worktree` 在 `c292752~1` (`ad21ee0`) 实测；合入 `demoScript.ts`（`44.71 kB`）与 `PersonalAgentPane`（`72.05 kB` / gzip `22.28 kB`，含每日简报与三层上下文管理）按需懒加载后，主入口仍较拆包前净降 **29.3%**（gzip **-29.6%**），全套 `node:test` 单测增至 **`70/70`**。

### 4.2 懒加载分包体积表（当前 `vite build` 实测，0 错误 / 0 `Circular chunk` 警告）

| 分包 Chunk | 原始体积 | gzip 体积 | 加载时机 |
| :--- | ---: | ---: | :--- |
| `vendor-mathlive-DQI6TdzY.js` | `829.73 kB` | `229.96 kB` | 点击公式键盘时动态加载 |
| `vendor-pdfjs-CpfMDvtf.js` | `501.41 kB` | `149.93 kB` | 导入整卷 PDF 时动态加载 |
| `pdf.worker.min-CIqJB0yW.mjs` | `1,271.92 kB` | — | 本地 PDF Worker（零 CDN） |
| `NotebookView-H6pv_euG.js` | `448.14 kB` | `291.62 kB` | 切至「错题本」（内含 20 个离线 KaTeX 字体） |
| `PersonalAgentPane-BcOCrr2n.js` | `72.05 kB` | `22.28 kB` | 进入「Agent」工作台或按 `Ctrl+K` 呼出右侧抽屉 |
| `ExamBankView-Dgwidkel.js` | `45.39 kB` | `13.30 kB` | 切至「真题库」 |
| `demoScript-B0PzjFsk.js` | `44.71 kB` | `18.07 kB` | 免 Key 演示对话触发时动态加载 |
| `ExamCropWorkbench-CsC9qz-q.js` | `40.11 kB` | `12.63 kB` | 进入试卷框选裁题工作台 |
| `mathTheorems-O7FCIt2G.js` | `37.97 kB` | `14.96 kB` | 调用本地检索/联网工具时按需加载 |
| `CreatorStudioView-B72O6rCV.js` | `35.24 kB` | `9.82 kB` | 切至「创造工坊」 |
| `taylorExpansionCanvasLoader-C96UV-2V.js` | `33.38 kB` | `8.85 kB` | 打开高数泰勒展开 Canvas |
| `SettingsModal-BaGFGuuv.js` | `29.11 kB` | `8.65 kB` | 点击左下角设置齿轮时按需加载 |
| `functionPlotLoader-B0yeBRPd.js` | `27.97 kB` | `8.20 kB` | 打开函数极限探索器 |
| `quadraticFormCanvasLoader-Bx6WPPsn.js` | `19.65 kB` | `6.17 kB` | 打开线代椭圆二次型 Canvas |
| `MemoryPanelView-CdSVHYr7.js` | `15.01 kB` | `5.02 kB` | 切至「长期记忆」 |
| `FlashcardView-CMcsvb0w.js` | `13.61 kB` | `4.32 kB` | 切至「抽认卡」 |
| `MathLivePopover-BilX5qh8.js` | `13.55 kB` | `4.97 kB` | 打开公式编辑器浮层 |
| `backup-DS24QZDl.js` | `9.23 kB` | `3.13 kB` | 设置页或异常救生舱导出备份时按需加载 |
| `CanvasSplitPane-CLECgN6s.js` | `5.18 kB` | `2.21 kB` | 展开右侧分屏 Canvas |

### 4.3 离线字体、单测与全站巡检指标

| 验收维度 | 实测结果 | 说明 |
| :--- | :--- | :--- |
| 离线学案内嵌字体 | **20 个** `data:font/woff2;base64` | `src/lib/html-template/katexStyles.generated.ts` |
| 离线学案模板外链 | **0 个** 非 SVG `http(s)://` | 单测自动排除 `http://www.w3.org/2000/svg` 命名空间，零外链字体/CDN |
| MathLive 本地预缓存字体 | **20 个** `.woff2` | `dist/mathlive-fonts/`（0 字体 404） |
| 主站构建 KaTeX woff2 字体 | **19 个** `.woff2` | `dist/assets/KaTeX_*.woff2` |
| `npm test`（`node:test`） | **70 / 70 通过**（21 suites，0 失败） | 耗时 `~300 ms`（18 → 38 → 54 → 57 → 61 → 64 → 66 → 70 条） |
| `npm run typecheck` | **0 错误** | `tsc --noEmit` |
| `npm run build` | **0 错误 / 0 `Circular chunk`** | `vite build` 耗时 `4.46 s` |
| 无头 Chrome CDP 全站双端验收 | **全 7 页通过（0 溢出 / 0 报错）** | `1440×900` & `375×812` 遍历 `home / agent / notebook / rag / flashcards / memory / studio`，`overflowFailures: 0`、`consoleErrors: 0` |
| 错题本重复徽标与手机学案表格断言 | **全部通过** | 错题本无 `演示开 · 免 API Key`；`375×812` iframe 宽 `325px`，12 个 `.rtable td` 全为 `display: block`，`docOverflow: 0`，4 个 `.formula-expr` 全 `textAlign: left` 且 `leftClipped: false` |
| 线上部署地址 | <https://socraticcalc.xyz> | Cloudflare Pages + Pages Functions（`v2-next` 分支） |

### 4.4 2x 高清截图素材清单（`1440×900 @2x`，2026-12-24 统一风格后全量重拍）

| 文件名 | 大小 | 画面内容 | 主题 |
| :--- | ---: | :--- | :--- |
| `docs/screenshots/01.png` | `148,809 B` | 今日主页（极简衬线问候 + 提问核 + 今日热身轻链接 + 新版 `Agent` 侧栏） | `parchment-light` |
| `docs/screenshots/02.png` | `680,166 B` | 对话与高数泰勒展开逐阶逼近右侧分屏 Canvas（无框流式正文 + 完整控件） | `parchment-light` |
| `docs/screenshots/03.png` | `393,206 B` | 对话公式键盘（线性代数标签 + 3×3 矩阵/行列式）与防剧透引导 | `parchment-light` |
| `docs/screenshots/04.png` | `537,319 B` | 错题本与学案工坊预览（全站视觉基准：无框页头 + 三档离线学案预览） | `parchment-light` |
| `docs/screenshots/05.png` | `185,979 B` | 清爽锐利 · 深色模式下的统一风格真题库视图（无框页头 + 单层试卷卡） | `crisp-dark` |
| `docs/screenshots/06.png` | `372,641 B` | 创造工坊（统一书卷风格：无框页头 + 薄弱记忆定制 + Gem 定制 + 创造模板） | `parchment-light` |
