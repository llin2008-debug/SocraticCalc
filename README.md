# SocraticCalc

面向工科数理（高等数学、线性代数等，支持扩展自定义学科）的苏格拉底式防剧透 AI 学习工作台。  
BG4L0070 人工智能通识导论课程双人协作项目，基于 Web + PWA 形态交付（线上演示：<https://socraticcalc.xyz>，Cloudflare Pages + Pages Functions），并在服务层预留 Capacitor 原生打包适配位。

---

## 核心功能一览

- **今日主页、个人学习管家 Agent 与全站统一书卷风格**：极简居中衬线问候主页（`AgentHomeView`：悬浮提问核、今日热身轻链接与 DDL 摘要），配合一级菜单 **`Agent`** 个人学习管家（`PersonalAgentPane`：全屏双栏 DDL/待办工作台 ⇄ `Ctrl+K` / 悬停图标呼出 380px 右侧抽屉、深度自定义人格且不受防剧透反问污染、L0–L3 权限分级与撤销/确认护栏、0-Token 每日简报推送、三层上下文滚动压缩）；全站 7 大模块统一对齐无框页头 + 单层纸面卡片 + 「书院温润 / 清爽锐利」深浅 4 预设主题与极细自适配滚动条。
- **防剧透苏格拉底分步引导 + 自动三意图分流 + 推理折叠面板**：针对具体解题题干严格遵守“不直接给答案、每次只推进一小步”的引导原则，并提供「给个强提示」「看当前步解析」逃生按钮；自动在**解题引导 / 概念讲透 / 交互创造**三类意图间分流；支持题型速通 Gem 与流式 `<think>` 推理过程折叠面板。
- **确定性数值抽点验算与状态徽章**：手写零依赖、无 `eval` 递归下降 AST 数学验算引擎（`verify_math_numerically`），覆盖等价变形、求导、不定积分（含 `+C` 不变性）、定积分、方程根及 `2×2`/`3×3` 矩阵行列式（`matrix_det`）验算，并在对话气泡渲染客观验算状态徽章。
- **沙箱隔离交互数学 Canvas**：基于无同源 `<iframe sandbox="allow-scripts">` 与首行严格 CSP 隔离运行交互组件，内置高数「泰勒展开逐阶逼近」与线代「正交变换法 vs 配方法」双官方分屏 Canvas 演示（含默认缩放平移控件）以及无 `eval` 函数极限探索器。
- **57 条本地定理速查库、同义词归一化与大陆直连兜底**：内置覆盖高数/线代/概率的 57 条高频核心定理索引，结合 `Intl.Segmenter('zh-CN')` 伪向量 RAG、常见错别字/同义词归一化与大陆直连学术源（OpenAlex / arXiv）4 秒硬超时兜底，无密钥也能稳定检索。
- **滞后增量上下文压缩与贴图压图 UX**：按固定三档配额（轻量 `24K` / 标准 `96K` / 重型 `240K` 估算 Token）执行滞后窗口增量摘要压缩且无损 UI 聊天记录；支持 `Ctrl+V` 剪贴板贴图自动压缩、消息重新生成与编辑重发。
- **MathLive 公式软键盘（含线性代数标签）与实时预览**：按需懒加载 `mathlive` 可视化公式键盘（微积分 / 线性代数 / 通用符号三标签，内置 2×2 & 3×3 矩阵、行列式、增广矩阵、特征值等模板），由 PWA 本地预缓存 20 个 MathLive `.woff2` 字体（零外部 CDN 字体请求）；输入卡内嵌 KaTeX 实时预览。
- **统一风格错题本与响应式离线 HTML 学案工坊**：错题本采用对齐主工作台的紧凑工具栏与全局 4 主题语义令牌；支持错题筛选、标记掌握、三档题量学案生成（精简速览版 / 标准复盘版 / 强化刷题版），导出**内联 20 个 KaTeX `.woff2` 字体、零外链**的单文件 `.html` 学案，自带答案折叠、窄屏自动堆叠卡片表格（`.rtable` + `data-label` + 公式左对齐防裁切）、表内数学竖线保护与打印恢复表格 `@media print` 样式。
- **PDF 试卷裁题、AI 试卷切题、SM-2 抽认卡与创造工坊**：懒加载 `pdfjs-dist` 实现整卷 PDF 本地渲染与框选切题（支持 AI 结构化切题与本地回退）；集成 SM-2 抽认卡、受控 Agent 工具链、结构化长期记忆与「创造工坊」（声明式插件与 Skill 管理）。
- **容错兜底、单测护城河与无密钥演示**：内置顶层 `AppErrorBoundary` 救生舱（含脱敏备份导出出口）与 API 错误中文人话化，配备 **66 条**零依赖 `node:test` 自动化单测；默认开启免 Key 演示模式（AC-6），数据持久化于 Dexie (IndexedDB)。

---

## 10 分钟快速启动

### 环境要求

- **Node.js**：**推荐 ≥ 22.13**（最低要求 **≥ 20.19**，匹配 `vite-plugin-pwa@2.0.0` 与 `pdfjs-dist@6.5.438` 的 `engines.node` 要求）。
- 现代桌面端或移动端浏览器（Chrome / Edge / Safari）。

### 克隆与开发启动

```bash
git clone https://github.com/llin2008-debug/SocraticCalc.git
cd SocraticCalc
npm install
npm run dev
```

> 说明：`npm install` 会自动准备 `mathlive` 及其本地 `.woff2` 字体资源；`npm run dev` 会挂载本地 `/api/chat` 与 `/api/search` 开发代理。

### 自动化单测、类型检查与生产构建

```bash
npm test                                    # 66/66 零依赖 node:test 单测
npm run typecheck && npm run build && npm run preview
```

### 运行模式区别

- **`npm run dev`（或部署至 Cloudflare Pages / Vercel）**：完整模式，包含 `/api/chat` 与 `/api/search` 转发代理（Cloudflare Pages 自动挂载 `functions/api/*`，Vercel 使用 `api/*`），**接入真实大模型 API 与联网搜索时必须使用此模式**。
- **`npm run preview`**：纯静态预览模式，仅用于验证生产构建产物与**无密钥演示模式**（不挂载 `/api/*` 开发代理）。

---

## 3 步无密钥演示体验路径（评审直通）

应用启动后默认处于「**演示开**」状态（左侧边栏左下角开关可见），无需填写任何 API Key 即可完成全部体验：

1. **空白页 2×2 场景引导卡与双官方分屏 Canvas**：
   - 在对话空白页直接体验真实的 **2×2 四张引导卡**：
     1. **「防剧透解题引导」**（高数）：体验经典不定积分分步引导、逃生按钮（「给个强提示」「看当前步解析」）与「完成本题 · 变式检测」；
     2. **「泰勒展开逐阶逼近（分屏 Canvas）」**（高数 · 可视化）：点击「右侧分屏展开」，切换 `sin x`、`eˣ` 与 `ln(1+x)`，点击「逐阶播放」/「插入当前展开式」，使用 `+` / `−` / `重置视图` 与探针观察截断误差与收敛边界；
     3. **「正交变换法 vs 配方法（分屏 Canvas）」**（线代 · 可视化）：点击「右侧分屏展开」，拖动滑块 $t \in [0, 1]$ 或点击「自动演示」同屏对比椭圆刚体旋转（主轴夹角恒 90.0°）与剪切畸变；
     4. **「自由创造 / 定制交互工具」**（创造）：一键在输入框填入 `/canvas ` 草稿，按学习主题定制交互几何画布或专属符号包。
   - 亦可直接输入斜杠命令 `/taylor`、`/canvas`（以及 `/create`、`/mistakes`、`/search`）快速唤起对应演示或工具。
2. **错题本与离线 HTML 学案**：
   - 切换至左侧「**错题本**」，试点击「**标为已掌握**」体验状态同步。
   - 切换至「**学案工坊**」，选择「**标准复盘版**」生成学案，并导出零外链离线 `.html` 文件（双击即可在浏览器打开并查看公式、折叠答案与打印预览）。
3. **完整学习闭环**：
   - 依次切换查看左侧「**真题库**」「**抽认卡**」「**长期记忆**」「**创造工坊**（含 `+ 自由创造`）」，体验真题检索、SM-2 复习卡片、长期记忆管理与声明式插件 / Skill 扩展。

---

## 接入真实大模型 API（可选）

1. 使用 `npm run dev` 启动项目（或使用部署在 Vercel 的站点）。
2. 点击**左侧边栏底部的齿轮图标**打开设置弹窗（移动端请先点击左上角菜单按钮展开侧栏抽屉）。
3. 填写任意 OpenAI 兼容接口参数并测试连接（兼容云端服务商及本地 OpenAI 兼容网关，如 Ollama）：
   - `Base URL`：例如云端服务商提供的 `/v1` 地址，或本地网关地址（如 `http://localhost:11434/v1`）
   - `API Key`：对应接口密钥（本地无鉴权网关可按需留空）
   - `Model`：目标模型名称
4. 关闭左下角的「**演示开**」开关，即可开始真实模型对话。

> **安全声明**：API Key 仅保存在用户浏览器本地存储中，源码仓库不包含 `.env` 文件或任何密钥；导出的全量 JSON 备份会自动剔除所有 API Key。

---

## 目录结构与双人分工边界

```text
SocraticCalc/
├── api/                         # Vercel 无服务器代理（chat.ts / search.ts）
├── docs/
│   ├── screenshots/             # 6 张 1440×900 @2x 最新全站统一风格实机截图
│   ├── REPORT_MATERIALS.md      # 课程报告与答辩 PPT 量化素材包
│   ├── DEMO_SCRIPT.md           # ≤2 分钟录屏分镜、5 分钟答辩路径与 Q&A 口径
│   └── SESSION_CHANGELOG_2026-12-24.md  # 本轮 UI 统一、个人 Agent 与细节打磨完整变更录
├── tests/                       # 零依赖 node:test 单测（66/66）与 ts-loader.mjs（支持 ?raw）
├── public/
│   └── sample-exams/            # 预置高数、线代 Markdown 示例真题
├── src/
│   ├── components/
│   │   ├── chat/                # 对话主视图、演示剧本、MathLive 公式输入、工具时间线
│   │   ├── common/              # 通用 UI、MathMarkdown 与 AppErrorBoundary 救生舱
│   │   ├── exam/                # PDF 试卷导入、框选裁题工作台
│   │   ├── layout/              # 侧栏、顶栏与响应式壳层
│   │   ├── memory/              # 长期学情记忆面板
│   │   ├── notebook/            # 错题本与 HTML 学案工坊（成员 B）
│   │   ├── personalization/     # 暖赭石书卷主题与个性化配置弹层
│   │   ├── plugins/             # 抽认卡（Flashcard）与插件管理组件
│   │   ├── rag/                 # 真题库管理与伪向量检索调试台
│   │   ├── settings/            # 懒加载模型接口、搜索配额与备份设置弹窗
│   │   ├── studio/              # 创造工坊（自由创造、实验台、Skill/插件）
│   │   ├── subjects/            # 统一学科注册与新建向导
│   │   └── widgets/             # 沙箱隔离交互组件与分屏 Canvas 容器
│   ├── data/
│   │   └── mockMistakes.ts      # 演示预置错题数据（成员 B）
│   ├── hooks/                   # 通用 React Hooks
│   ├── lib/
│   │   ├── agent/               # 受控工具注册表、滞后增量压缩与 AST 数值验算器
│   │   ├── chat/                # 会话状态与复盘摘要辅助
│   │   ├── db/                  # Dexie IndexedDB 底座与脱敏备份
│   │   ├── exam/                # PDF 渲染与试卷数据辅助
│   │   ├── html-template/       # 离线可打印 HTML 学案固定模板（成员 B）
│   │   ├── markdown/            # 零依赖 GFM 表格修复与分块纯函数（gfmTable.ts）
│   │   ├── media/               # 剪贴板贴图自动压缩工具
│   │   ├── plugins/             # 声明式插件解析、SM-2 抽认卡调度与安全扫描
│   │   ├── prompts/             # 苏格拉底防剧透与变式判题提示词
│   │   ├── rag/                 # 防公式截断切片、57 条定理速查库与伪向量检索
│   │   ├── search/              # 联网搜索客户端封装与中英数理词表
│   │   ├── subjects/            # 学科注册表
│   │   ├── theme/               # 语义色板与主题引擎
│   │   └── widgets/             # 沙箱桥接与内置/官方演示组件
│   ├── services/                # 网络请求与导出隔离层（llm / apiEndpoint / exportHtml / exportMarkdown / fileExport 等）
│   └── types/                   # TypeScript 类型定义（含 3 个共享冻结契约）
├── vite.config.ts               # 本地开发代理、MathLive 字体插件、PWA 与 manualChunks 拆包
├── AGENTS.md                    # AI 编程协作规范
└── spec.md                      # 需求规格说明书与阶段变更记录
```

### 双人模块边界

- **成员 A 专属**：`api/chat.ts`、`api/search.ts`、`vite.config.ts`、`src/services/llm.ts`、`src/lib/prompts/`、`src/lib/rag/`、`src/components/chat/`、`src/components/rag/`、`src/components/settings/`（以及 `v2-next` 新增的底座、插件、Agent、Canvas 与创造工坊模块）。
- **成员 B 专属**：`src/services/exportHtml.ts`、`src/lib/html-template/`、`src/components/notebook/`、`src/data/mockMistakes.ts`、`public/sample-exams/`。
- **共享冻结契约（变更须双方确认）**：`src/types/rag.ts`、`src/types/mistake.ts`、`src/types/settings.ts`。

---

## 界面预览

以下 6 张截图均在生产构建产物（`npm run preview`）、`1440×900 @2x`（DPR=2）下实机采集（`05.png` 为清爽锐利深色 `crisp-dark`，其余为书院温润浅色 `parchment-light`）：

### 1. 今日主页（极简衬线问候 + 提问核 + 今日热身轻链接 + 新版 `Agent` 侧栏）
![今日主页](docs/screenshots/01.png)

### 2. 对话与高数泰勒展开逐阶逼近（无框流式阅读 + 右侧分屏 Canvas）
![对话与泰勒展开分屏 Canvas](docs/screenshots/02.png)

### 3. 对话公式键盘（线性代数标签 + 3×3 矩阵/行列式）与防剧透引导
![线性代数公式键盘与防剧透引导](docs/screenshots/03.png)

### 4. 错题本与学案工坊预览（视觉基准：无框页头 + 三档离线学案预览）
![错题本与学案工坊预览](docs/screenshots/04.png)

### 5. 清爽锐利 · 深色模式（`crisp-dark`）下的统一风格真题库视图
![清爽锐利深色真题库](docs/screenshots/05.png)

### 6. 创造工坊（统一书卷风格：无框页头 + 薄弱记忆定制 + Gem 定制 + 创造模板）
![创造工坊](docs/screenshots/06.png)
