# SocraticCalc 会话变更记录（2026-12-24 · `v2-next`）

> 本文档完整记录本轮协作会话中在 `v2-next` 分支上完成的 **7 个连续迭代里程碑**（从 v2.1.1 终版打磨、Claude/Linear 级界面重构、L0–L3 个人学习管家 Agent、每日 0-Token 简报与三层上下文管理，到全站视觉向「错题本」统一对齐与 `01~06.png` 全量重拍）。  
> 全程严守 `AGENTS.md` 红线：**零新增 npm 依赖**、**零改动 Dexie `SCHEMA_VERSION = 1`**、**零触碰共享冻结契约**（`src/types/{mistake,rag,settings}.ts`）、**零 API Key 泄漏**。

---

## 一、里程碑时间线总览

| 阶段 | Commit | 核心目标 | 关键验收指标 |
| :--- | :--- | :--- | :--- |
| 1. v2.1.1 终版打磨 | `d10ee9c` | 宁静居中主页、扁平 7 项侧栏、4 套精致色板、P0/P1 链路修复（RAG 召回、400 回退、`<think>` 解析、LaTeX JSON 修复）、`demoScript` 按需懒加载 | `61/61` 单测通过，主包瘦身 |
| 2. 书卷极简 UI 升级 | `ebf7f2c` | 借鉴 Claude / Linear / Perplexity：无框 AI 阅读流、安静侧栏底栏、衬线编辑主页、`CanvasSplitPane` 去冗余，并经授权减薄 `NotebookView` 嵌套边框 | 桌面 & 移动 0 溢出，建立错题本视觉基准 |
| 3. 主页今日热身降噪 | `1f159d7` | 将主页厚重「今日热身」卡片收敛为单行安静超链接（`今日热身 · N 张抽认卡待巩固 前往复习 →`） | 主页零视觉抢眼块 |
| 4. L0–L3 个人学习管家 Agent | `9c22374` | 落地独立于苏格拉底防剧透规则的个人管家 Agent：右侧抽屉 ⇄ 全屏双栏工作台（`Ctrl+K`）、深度自定义人格、6 个聚合受控工具（L1 只读 / L2 温和操控+一键撤销 / L3 删除与学案确认卡）、DDL 倒计时与每日待办；对话气泡显示真实 Gem 名称；主页「近期」去除杂乱正文预览 | `64/64` 单测通过，`PersonalAgentPane` 懒加载 |
| 5. 默认名称统一为 `agent` | `e73192e` | 将个人学习管家默认名称与占位示例统一调整为 `agent` | 代码、测试、界面文案一致 |
| 6. 侧栏升格 `Agent` + 每日简报 + 三层上下文 + 细节抛光 | `50f4648` | ① 侧栏 `对话` → `Agent`（直进全屏双栏，悬停图标/`Ctrl+K` 呼出右侧抽屉），恢复顶部满宽 `+ 新建对话`；② 全局 6px 极细自适配滚动条、变式检测卡扁平化、居中圆形回到底部按钮+底部渐隐遮罩、自动隐藏闲置空「新对话」；③ 可开关 0-Token 每日简报 + 可选浏览器桌面通知；④ 三层上下文管理（L0 实时快照 + 10 条瘦身窗口 + 超 16 条/跨天自动滚动压缩摘要）；⑤ 对话与错题本一键「加待办」 | `66/66` 单测通过，CDP 全链路通过 |
| 7. 全站视觉向「错题本」统一 + 截图全量重拍 | *(本提交)* | 统一 `App.tsx` 页宽（`max-w-6xl`）与 5 大视图（`ExamBankView`、`FlashcardView`、`MemoryPanelView`、`CreatorStudioView`、`PersonalAgentPane`）的无框编辑页头、浅灰槽纸白分段切换器与单层纸面卡片；重拍全套 `docs/screenshots/01~06.png` 并同步更新文档 | 7 Tab 桌面/375px 移动全 0 溢出、0 控制台错误 |

---

## 二、核心架构与功能变更明细

### 1. 个人学习管家 Agent（L0–L3 权限模型 + 独立人格）
- **核心文件**：
  - `src/types/personalAgent.ts`：独立定义人格档案、DDL、每日待办、工具事件（含 L2 撤销快照与 L3 确认负载）、简报与上下文元数据。
  - `src/lib/agent/personalAgentProfile.ts`：4 套快捷预设（冷静高效秘书 / 温柔陪伴学长 / 严厉考前督导 / 极简极客助理），支持自定义名字、徽标、称呼、沟通节奏、800 字自由人设、400 字个人排程习惯、DDL 预警天数及每日推送开关。
  - `src/lib/prompts/personalAgent.ts`：完全独立于 `CORE_IRON_RULES`（绝不套用苏格拉底反问），每轮自动注入 L0 实时应用快照（当前页面、激活会话、会话统计、到期卡、待复习错题、临近 DDL 与今日待办）以及滚动备忘摘要。
  - `src/lib/agent/personalAgentTools.ts`：6 个聚合受控工具（`get_app_context`、`manage_sessions`、`manage_study_plan`、`manage_mistakes_and_guide`、`manage_flashcards_and_memory`、`navigate_and_theme`），严格执行 L2 一键撤销与 L3（删会话 / 删错题 / 生成三档学案）显式确认卡片护栏，严禁接触任何 API Key。
  - `src/lib/db/studyPlanRepo.ts`：将学习计划（`plan_v1`）、常驻对话线程（`thread_v1`）与元数据（`meta_v1`）全部复用存放在 Dexie `pluginData`，零改动数据库 Schema，不污染普通解题会话列表。
  - `src/components/agent/PersonalAgentPane.tsx`：按需 `React.lazy()` 懒加载（`72.05 kB` / gzip `22.28 kB`），支持侧栏 `Agent` 一级入口直进全屏双栏工作台（左 DDL/待办 + 右对话）与 `Ctrl+K` / 悬停图标在任意页面呼出 380px 右侧抽屉无缝切换。

### 2. 每日 0-Token 简报推送与三层上下文防膨胀
- **每日简报（可关闭）**：
  - `ensureDailyBriefingIfEnabled` 与纯函数 `buildDailyBriefingContent` 在每天首次打开应用时零 API 消耗汇总临近 DDL、到期抽认卡、待复习错题与历史未完待办，写入 Agent 线程并点亮侧栏 `Agent` 提醒圆点（进入即自动消点）。
  - 简报卡片附带一键操作按钮：**「顺延昨日未完待办（N）」**（自动去重顺延至今日）与 **「让 agent 细化今日计划」**；支持在设置中可选开启浏览器桌面通知（默认关闭，需用户主动授权）。
- **三层上下文管理**（`src/lib/agent/personalAgentContext.ts`）：
  - **Tier 1（实时真理层）**：L0 实时快照每轮现算，DDL / 待办 / 会话状态永不过期。
  - **Tier 2（瘦身滑窗 + 滚动摘要）**：发送给模型时仅保留最近 **10 条**消息，将冗长历史工具 JSON 压为单行 `[操作记录: ...]`；当记录超过 **16 条**或**跨越日期且超 10 条**时，本地纯规则自动将滑出消息归并为 `≤320` 字的 `[近期管家备忘摘要]` 持久化至 `meta_v1`（零 Token 消耗，UI 端全量无损保留并按 `今天 / 昨天 / M月D日` 分割展示）。
  - **Tier 3（长期记忆与可控重置）**：支持设置内查看当前窗口/摘要统计、一键「立即压缩早期记录」及明确保留 DDL/待办/人格/长期记忆的「开启新一天」。

### 3. 全站视觉统一（以 `NotebookView` 为视觉基准）
为了消除各模块间页宽不齐、顶部灰框套娃和大块实心赭石色 Tab 导致的割裂感，将全站统一收敛至「错题本」编辑书卷规范：

| 维度 | 改造前痛点 | 统一规范（对齐 `NotebookView`） |
| :--- | :--- | :--- |
| 页面宽度 | 错题本 `max-w-6xl`，真题库/抽认卡/长期记忆 `max-w-3xl`，创造工坊 `max-w-4xl` | `App.tsx` 释放外层窄约束，5 大业务页统一 `max-w-6xl px-4 pb-12 pt-4 sm:px-6 sm:pt-5`（主页保持居中 680px 提问核） |
| 页面页头 | 顶部被圆角灰大框、大图标块与整宽实心赭石 Tab 占满 | 无框直接落于画布：`var(--font-display)` 衬线标题 + 单行 `tabular-nums` 点分隔摘要 + 单条 `border-b border-border/80` 底线 |
| 分段切换与筛选 | 混用整条实心 `bg-accent text-white`、带边框药丸与浅灰槽 | 统一浅灰槽 `bg-surface/85 p-1`（筛选 `bg-surface/80 p-0.5`）+ 选中态纸白块 `bg-canvas text-ink shadow-sm ring-1 ring-ink/[0.06]` |
| 卡片嵌套层级 | 抽认卡外白框套内灰盒；长期记忆顶框套橙色警告盒；创造工坊分区大白框套卡片 | 彻底去盒中盒：分区用小标题+发丝线平铺，仅条目卡片保留单层轻边框 `border-border/80 bg-canvas` |
| 全局微交互抛光 | Windows 原生粗灰滚动条、底部回到底部按钮遮挡文本、闲置空「新对话」残留 | 6px 全局半透明自适配细滚动条、输入框上方 24px 渐隐遮罩 + 居中圆形回到底部按钮、自动隐藏未激活的 0 消息「新对话」、修复 `ExamBankView` 3 处无效 Tailwind 透明度类 |

---

## 三、最终自动化验收与实机截图清单

- **单元测试（`npm test`）**：`66 / 66` 通过（20 suites，0 失败，新增个人 Agent 隔离、DDL 倒计时、L2 撤销/L3 确认、三层上下文滚动压缩与 0-Token 简报单测）。
- **类型检查与生产构建**：`tsc --noEmit` 0 错误；`vite build` 耗时 `4.46 s`，0 `Circular chunk` 警告，主包 `index-DVfghM9z.js` 为 `583.11 kB`（gzip `185.76 kB`），较拆包前净降 **29.3%**（gzip **-29.6%**），PWA 预缓存 `78 entries (5263.77 KiB)`。
- **密钥安全扫描**：`git grep -E "sk-[A-Za-z0-9]{20,}"` 仅命中 `tests/corePureLogic.test.ts` 中的脱敏测试夹具，源码零真实密钥。
- **无缓存 Chrome CDP 双端巡检**：`1440×900` 桌面端与 `375×812` 移动端遍历全部 7 个一级模块（`home / agent / notebook / rag / flashcards / memory / studio`），均保持 **`0px` 横向溢出** 与 **`0` 控制台报错**。
- **全量重拍的高清截图（`1440×900 @2x`）**：
  - `docs/screenshots/01.png`（`148,809 B`）：今日主页（`parchment-light`，新版 `Agent` 侧栏 + 极简热身链接）
  - `docs/screenshots/02.png`（`680,166 B`）：无框流式对话 + 高数泰勒展开逐阶逼近右侧分屏 Canvas
  - `docs/screenshots/03.png`（`393,206 B`）：防剧透解题引导 + MathLive 公式键盘（线性代数 3×3 矩阵/行列式标签）
  - `docs/screenshots/04.png`（`537,319 B`）：错题本与三档离线学案工坊预览（视觉基准）
  - `docs/screenshots/05.png`（`185,979 B`）：清爽锐利深色模式（`crisp-dark`）统一风格真题库
  - `docs/screenshots/06.png`（`372,641 B`）：统一书卷风格创造工坊（薄弱记忆定制 + Gem 定制 + 自然语言模板）
