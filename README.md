# SocraticCalc

面向工科数理（高等数学、线性代数等，支持扩展自定义学科）的苏格拉底式防剧透 AI 学习工作台。  
BG4L0070 人工智能通识导论课程双人协作项目，基于 Web + PWA 形态交付，并在服务层预留 Capacitor 原生打包适配位。

---

## 核心功能一览

- **防剧透苏格拉底分步引导 + 自动三意图分流**：针对具体解题题干严格遵守“不直接给答案、每次只推进一小步”的引导原则，并提供「给个强提示」「看当前步解析」逃生按钮；自动在**解题引导 / 概念讲透 / 交互创造**三类意图间分流。
- **沙箱隔离交互数学 Canvas**：基于无同源 `<iframe sandbox="allow-scripts">` 与首行严格 CSP 隔离运行交互组件，内置高数「泰勒展开逐阶逼近」与线代「正交变换法 vs 配方法」双官方分屏 Canvas 演示（含默认缩放平移控件）以及无 `eval` 函数极限探索器。
- **MathLive 公式软键盘与实时预览**：按需懒加载 `mathlive` 可视化公式键盘，由 PWA 本地预缓存 20 个 MathLive `.woff2` 字体（零外部 CDN 字体请求）；输入卡内嵌 KaTeX 实时预览，并支持声明式符号包网格。
- **错题本与离线可打印 HTML 学案工坊**：支持错题筛选、标记掌握、三档题量学案生成（精简速览版 / 标准复盘版 / 强化刷题版），导出**内联 20 个 KaTeX `.woff2` 字体、零外链**的单文件 `.html` 学案，自带答案折叠与防分页截断 `@media print` 样式。
- **PDF 试卷裁题、本地真题库与学习闭环**：懒加载 `pdfjs-dist` 实现整卷 PDF 本地渲染与框选切题；内置基于 `Intl.Segmenter('zh-CN')` 的防公式截断伪向量 RAG 真题库；集成 SM-2 抽认卡、受控 Agent 工具链、结构化长期记忆、一键撤销及「创造工坊」（声明式插件与 Skill 管理）。
- **无密钥开箱演示与本地持久化**：默认开启免 Key 演示模式（AC-6），零配置即可完整体验核心流程；数据持久化于浏览器本地 Dexie (IndexedDB)，支持脱敏全量 JSON 备份导出/导入。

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

### 生产构建与静态预览

```bash
npm run typecheck && npm run build && npm run preview
```

### 运行模式区别

- **`npm run dev`（或部署至 Vercel）**：完整模式，包含 `/api/chat` 与 `/api/search` 转发代理，**接入真实大模型 API 时必须使用此模式**。
- **`npm run preview`**：纯静态预览模式，仅用于验证生产构建产物与**无密钥演示模式**（不挂载 `/api/*` 开发代理）。

---

## 3 步无密钥演示体验路径（评审直通）

应用启动后默认处于「**演示开**」状态（左侧边栏左下角开关可见），无需填写任何 API Key 即可完成全部体验：

1. **对话引导与交互 Canvas**：
   - 在对话空白页直接点击高数（根式分式不定积分）或线代（3×3 实对称矩阵正交对角化）示例题，体验防剧透分步引导、逃生按钮与解后变式判题。
   - **一键唤出双官方分屏 Canvas 演示**：点击空白页演示卡片「**泰勒展开逐阶逼近（分屏 Canvas）**」或「**正交变换法 vs 配方法（分屏 Canvas）**」，亦可在输入框使用斜杠命令 `/taylor`、`/canvas`；生成后点击卡片右上角「**右侧分屏展开**」或「**全屏**」，体验逐阶逼近/误差带观察、椭圆刚体旋转与剪切畸变对比及缩放平移控件。
   - 亦可点击「查错题 → 建 2 张泰勒卡 → 记记忆」或「画出 sin(x)/x 在 x→0 的图像探索极限」卡片，体验零 Key 受控 Agent 工具链（含刷新保留与一键撤销）及沙箱函数探索器。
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
├── public/
│   └── sample-exams/            # 预置高数、线代 Markdown 示例真题
├── src/
│   ├── components/
│   │   ├── chat/                # 对话主视图、演示剧本、MathLive 公式输入、工具时间线
│   │   ├── common/              # 通用 UI 与公式渲染组件
│   │   ├── exam/                # PDF 试卷导入、框选裁题工作台
│   │   ├── layout/              # 侧栏、顶栏与响应式壳层
│   │   ├── memory/              # 长期学情记忆面板
│   │   ├── notebook/            # 错题本与 HTML 学案工坊（成员 B）
│   │   ├── personalization/     # 暖赭石书卷主题与个性化配置弹层
│   │   ├── plugins/             # 抽认卡（Flashcard）与插件管理组件
│   │   ├── rag/                 # 真题库管理与伪向量检索调试台
│   │   ├── settings/            # 模型接口与搜索设置弹窗
│   │   ├── studio/              # 创造工坊（自由创造、实验台、Skill/插件）
│   │   ├── subjects/            # 统一学科注册与新建向导
│   │   └── widgets/             # 沙箱隔离交互组件与分屏 Canvas 容器
│   ├── data/
│   │   └── mockMistakes.ts      # 演示预置错题数据（成员 B）
│   ├── hooks/                   # 通用 React Hooks
│   ├── lib/
│   │   ├── agent/               # 受控工具注册表与执行循环
│   │   ├── chat/                # 会话状态与上下文压缩辅助
│   │   ├── db/                  # Dexie IndexedDB 底座
│   │   ├── exam/                # PDF 渲染与试卷数据辅助
│   │   ├── html-template/       # 离线可打印 HTML 学案固定模板（成员 B）
│   │   ├── plugins/             # 声明式插件解析与安全扫描
│   │   ├── prompts/             # 苏格拉底防剧透与变式判题提示词
│   │   ├── rag/                 # 防公式截断切片与伪向量检索
│   │   ├── search/              # 联网搜索客户端封装
│   │   ├── subjects/            # 学科注册表
│   │   ├── theme/               # 语义色板与主题引擎
│   │   └── widgets/             # 沙箱桥接与内置演示组件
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

以下 6 张截图均在生产构建产物（`npm run preview`）浅色暖纸主题、`1440×900 @2x`（DPR=2）下实机采集：

### 1. 空白新对话页（2×2 场景引导卡）
![空白新对话页 2×2 引导卡](docs/screenshots/01-zero-state-chat.png)

### 2. 高数泰勒展开逐阶逼近（右侧分屏 Canvas）
![高数泰勒展开逐阶逼近分屏 Canvas](docs/screenshots/02-taylor-split-canvas.png)

### 3. 线代正交变换法 vs 配方法（右侧分屏 Canvas）
![线代椭圆二次型对比分屏 Canvas](docs/screenshots/03-quadratic-split-canvas.png)

### 4. MathLive 可视化公式软键盘与输入框公式编辑
![MathLive 公式输入与实时预览](docs/screenshots/04-mathlive-katex-preview.png)

### 5. 错题本与离线可打印 HTML 学案工坊
![错题本与离线学案工坊](docs/screenshots/05-notebook-study-guide.png)

### 6. 创造工坊（4 类创造模板 + 自由创造）
![创造工坊 5 张卡片视图](docs/screenshots/06-creator-studio.png)
