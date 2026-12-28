# SocraticCalc v3 分阶段重构与优化路线图

> 修订日期：2026-12-28｜基准分支：`v3-personal`（HEAD `77990c2`，领先 `origin/v3-personal` @ `9017a0e` 1 个提交）
> 课程基线：`main` @ `7b25eca`（课程里程碑标签 `v2.1-course-submission` @ `2fed985`，冻结至 2026-12-30；遵循 `AGENTS.md` §5，未获用户明确合并指令前严禁触碰 `main`）
> 全局门禁：每个 Phase 完成后均需通过 `npm run typecheck`、`npm test`、`npm run build`（0 错误、全量单测通过），并满足对应 Phase 验收标准。

## 已完成项（无需再做）

- [x] **静默验算提示词修复**：已提交并推送为 `813b72e`（`src/lib/prompts/socratic.ts`、`src/lib/prompts/personalAgent.ts`）。
- [x] **Git 隐私邮箱切换**：local 与 global `user.email` 均已切换为 GitHub `noreply` 地址。
- [x] **同日多套诊断卡防剧透隔离**：已提交并推送为 `9017a0e`（`src/types/coach.ts`、`src/lib/coach/boxScheduler.ts`、`src/components/agent/useCoachTrack.ts`、`src/components/agent/PersonalAgentPane.tsx`、`tests/coachCore.test.ts`）。
- [x] **顶栏重置按钮替换为压缩按钮**：已本地提交为 `77990c2`（待随 Phase 1 一并推送）；`PersonalAgentPane.tsx` 顶栏改为 `Shrink` 立即压缩按钮并补充单行 `compactTip` 反馈条；「开启新一天（清空对话）」保留在设置面板内；教练轨压缩按钮暂置灰，待 Phase 3 接通。

## Phase 0：发布切换与仓库卫生（12-30 答辩结束后、获用户显式指令执行）

- [x] **清理未跟踪目录 `Microsoft/`（已在 Step 0 前置完成）**：删除 PowerShell 模块分析缓存目录并在 `.gitignore` 加入 `Microsoft/`。
- [ ] **Production D1 建库与主干合并（须用户显式指令）**：
  - 在 Cloudflare 新建生产环境 D1 数据库并执行 `migrations/0001_sync.sql`。
  - 在 Cloudflare Pages Production 控制台绑定 `SYNC_DB`（遵循 `AGENTS.md` §5，严禁在仓库新增/修改 `wrangler.toml` / `wrangler.jsonc`）。
  - 获明确指令后将 `v3-personal` 合并至 `main`。
- [ ] **同步对外文档与清理旧分支**：更新停留在 2026-12-24 的 `README.md` 与 `spec.md`（移除已下线的 `demoMode` 描述，补齐 D1 E2EE 同步与三档辅导模式），清理已合入的 `v2-next`、`feat/*` 旧分支（删除远端分支不可逆，须逐个经用户确认）。
- **验收标准**：线上 `https://socraticcalc.xyz` `/api/sync/pull` 与 `/api/sync/push` 正常响应非 `503`；工作区无未跟踪杂文件。

## Phase 1：高优先级隐患与红线收口（改动小、零架构风险）

- [ ] **修正考前禁读锁依赖倒置与补齐 3 处实测漏口（高优先）**
  - 将 `isExamLockActive` 从 `src/lib/coach/coachContextBuilder.ts` 迁入 `src/lib/coach/examLockGuard.ts`（消除守卫反向依赖上下文构建器），并删除重复的 `coachContextBuilder.filterUnlockedRagDocs`。
  - **迁移现有测试**：`tests/coachCore.test.ts` 改为断言 `filterUnlockedExamDocuments`（注意返回结构为 `{ unlocked, blocked }` 而非 `{ unlocked, blockedIds }`）。
  - **补齐 3 处真实漏口**：
    1. `coachContextBuilder.ts`：锁生效日期改按 `todayKey`（而非次日 `targetDate`）判定，防止 `unlockAfterDate` 为今日时考前当晚提前放行；并对拼入提示词的 `mistakeMetas` 执行 `findMatchingExamLock` 过滤（`personalAgentRunner.ts` 显式传入 `todayKey`）。
    2. `src/lib/agent/toolRegistry.ts`：`query_mistakes` 接入 `exam_locks` 物理过滤。
    3. `src/lib/db/memoryRepo.ts`：`recallRelevantMemories` 接入 `exam_locks` 物理过滤（供普通对话轨与 Phase 3 双轨复用）。
  - 在 `examLockGuard.ts` 补充统一错题元数据与长期记忆过滤函数，并补单测覆盖上述 3 处漏口及 `docId` / `examSetId` / 关键词 / 标签锁一致性。
- [ ] **修复备份恢复漏刷教练与同步镜像（已实锤 Bug）**（`src/lib/db/backup.ts`、`src/lib/coach/coachRepo.ts`、`src/lib/sync/syncStorage.ts`）
  - 实测 `syncBackupMirrorsToLocalStorage` 仅回写了 4 个键，漏刷全部 10 个 `socraticcalc_coach_*` 镜像（含 `socraticcalc_coach_exam_locks_v1`、`socraticcalc_coach_journals_v1`）及 `builtin-sync` 游标/镜像；同时 `listCoachJournals()` 会合并旧 `localStorage` 镜像导致已删/较新 journal 复活。
  - 直接复用 `src/lib/sync/syncStorage.ts` 常量补刷全部教练镜像，清理/重置 `builtin-sync` 脏队列/游标（保留本机已启用配对参数但重置 `lastPulledSeq: 0`），`listCoachJournals()` 在 Dexie 就绪时仅以 Dexie 为权威，并补单测。
- [ ] **修复 4 处真实色彩违规与静态防回退正则**
  - 真实违规色值共 4 处（此前“约 27 处”包含 `translate-*` 误匹配）：
    - `src/components/exam/ExamCropWorkbench.tsx:1463`：`bg-emerald-500/150/10 hover:border-indigo-500` → `bg-emerald-500/10 hover:border-accent`（保留 `:1431` 白色 PDF `<canvas>`）。
    - `src/components/common/KatexSelfCheckCard.tsx:63`：`bg-slate-900 ... text-slate-100` → 暖纸语义令牌。
    - `src/components/rag/ExamBankView.tsx:158,172,217`：`ring-slate-200/80` 与 `bg-slate-900/70 ... text-white` → 语义令牌。
  - 静态回归测试须使用类名前缀边界正则（如 `(?<![a-zA-Z0-9-])(?:bg|text|border|ring|from|to|via|divide|outline|fill|stroke|decoration|placeholder|caret|accent)-(?:slate|indigo)(?:-\d+(?:\/\d+)?)?(?![a-zA-Z0-9-])`），避免误报 `translate-*`。
- [ ] **统一文件导出隔离层**
  - `src/components/notebook/notebookStorage.ts` 的 `downloadMistakesBackup` 改为 `async` 并委托 `src/services/fileExport.ts` 的 `exportFile()`，同步更新 `src/components/notebook/NotebookView.tsx` 调用处为 `await`。
  - `src/services/exportHtml.ts` 的 `exportStudyGuideHtml` 统一委托 `exportFile()`，消除重复的 `isCapacitorNative()` 与裸 `anchor.download`。
- [ ] **修复错题本文案与云同步冲突**（`src/components/notebook/NotebookView.tsx:458`）
  - 将 `本地存储，不上传云端` 更新为 `本地优先存储`。
- **验收标准**：禁读锁一致性与 3 处漏口单测通过；备份恢复镜像单测通过；全仓零违规 `indigo-*` / `slate-*` 色值；导出路径全部收敛在 `src/services/fileExport.ts`。

## Phase 2：移动端与桌面端 UI / 交互精修（体感提升最大）

- [ ] **拆出独立一级页面「今日计划」**
  - 移动端无底栏（采用 44px 顶部轻条 + 左侧抽屉 + `mobileTopTitle` + `useMobileBackGuard`），不强塞底栏。
  - 同步更新全仓 Tab 枚举与校验：`src/App.tsx`、`src/components/layout/AppSidebar.tsx`、`src/types/personalAgent.ts`、`src/lib/prompts/personalAgent.ts`（`TAB_DISPLAY_NAMES`）、`src/lib/db/studyPlanRepo.ts`、`src/components/home/AgentHomeView.tsx`、`src/lib/agent/personalAgentTools.ts`（`:300`/`:505`/`:2687`），**不新增工具**（保持 12 个受控工具上限）。
  - 提升共享弹窗 `CoachReviewModal`（8 分钟回炉）与 `CoachSeuImportModal`（排课/禁读锁/导入）至 `App.tsx` / `SharedCoachModals.tsx`，确保 `plan` / `agent` / `Ctrl+K` 抽屉均可唤起。
  - 新建全宽自适应页面 `src/components/agent/AgentPlanPage.tsx`（桌面双栏网格、移动端全屏纵向滚动），承载今日学习盒、课程游标、三率审计、DDL 倒计时与今日复习待办；监听 `combinedAuxRevision` 实时联动 `Ctrl+K` 抽屉修改。
  - 打通 `onTriggerEveningReport` 跨 Tab 交接：`plan` 页点击晚间汇报时切至 `agent` + `coach` 轨并携带 `pendingAgentDraft`。
  - `src/components/agent/PersonalAgentPane.tsx`：剥离嵌入式待办/学习盒面板与弹窗，回归纯粹双轨对话，顶部仅保留 1 行紧凑状态条一键跳转 `plan` 页。
- [ ] **重构「解后复盘卡」**（`src/lib/chat/reviewSummary.ts`、`src/components/chat/PostSolveReviewCard.tsx`）
  - 本地提炼逻辑（位于 `reviewSummary.ts`）按上一条 `readyForQuiz` 消息切段，收窄为仅扫描**当前最后一道题**；过滤寒暄/过渡开场句；优先提取结构化切入点、公式与易错坑并与顶部总结去重。
  - 解题后默认折叠为紧凑单行动作条（保留「一键制成抽认卡」「导出 .md」与「展开摘要」）。
- [ ] **回底 `↓` 悬浮按钮避让公式**
  - `src/components/chat/ChatWorkspace.tsx:4953`：调整为右侧停靠 `right-3 -top-10 z-20 sm:right-5`。
  - `src/components/agent/PersonalAgentPane.tsx:1856`：调整为右侧对齐 `flex justify-end pr-3 sm:pr-5 -mt-9 mb-1`，避免遮挡居中公式与正文。
- [ ] **侧栏与今日主页细节打磨**（`src/components/layout/AppSidebar.tsx`、`src/components/home/AgentHomeView.tsx`）
  - 248px 侧栏采用紧凑中文时间（`37分`/`2时`/`3天`/`1月`），避免拉长挤压标题。
  - 去除顶导航 Tab 选中项冗余圆点，**严格保留会话行 `:324` 生成中脉冲点**；「近期会话」子项增加约 `8px` 树形缩进（`pl-3`）。
  - 拆分左下角同步状态区 `:741-768` 容器消除嵌套 `<button>`（左侧主按钮显示状态与上次同步相对时间并打开弹层，右侧独立刷新图标按钮触发立即同步）。
  - 今日主页行动入口补充轻胶囊热区（`bg-surface/80 border border-ink/10 rounded-full`）；单条「近期」记录加极淡上下分割线；副标题临近考试倒计时天数略加字重。
- **验收标准**：375px 手机视口下 `agent` 对话区无待办面板挤压、无 `↓` 按钮压公式；`plan` 页全屏纵向滚动流畅、零横向溢出；解后复盘卡默认折叠且展开无寒暄/跨题混杂；`PERSONAL_AGENT_TOOLS.length === 12`。

## Phase 3：Agent 管家上下文管道统一

- [ ] **先产出上下文注入对照表，再统一「核心底座 + 轨道增量」模型**
  - 先列清 `日常` 轨与 `本周教练 Wxx` 轨各自注入的快照、工具与预算，再重构 `src/lib/agent/personalAgentRunner.ts`、`personalAgentContext.ts`、`src/lib/prompts/personalAgent.ts`、`coachContextBuilder.ts`。
  - **事实共享、语气分轨**：双轨共享 `customHabits` + 统一 L0 快照 + 真正接入并自动注入经 `exam_locks` 脱敏的 `memoryRepo` 长期记忆 Top N（复用 `recallRelevantMemories` / `formatMemoryPromptLines`，并为各区设明确字数/条数配额防 Prompt 膨胀）。
  - **语气策略**：**日常轨**套用用户自定义人格与称呼；**本周教练 Wxx 轨**保持严肃、克制、重证据的考前教练口径。
- [ ] **双轨共用历史窗口与滚动压缩管道**
  - 教练轨告别 `personalAgentRunner.ts:148` 的 `history.slice(-14)` 纯文本硬截，统一走 `preparePersonalAgentContext`。
  - **类型扩展**：`CoachWeeklyThreadMeta`（`src/types/coach.ts`）需增补可选 `contextSummary` 与 `summarizedCount` 字段，并同步更新 `coachRepo.ts` 持久化、滚周清空、`syncApplyRemote.ts` 合并与 `AgentPersonaSettingsView.tsx` 联动展示。
  - **摘要整块淘汰避坑**：`summarizeEvictedAgentMessages` 淘汰前须先把 `previousSummary` 按 `' | '` 拆回独立旧块，防止超 320 字时一次性抹光历史摘要。
  - 解除顶栏压缩按钮在教练轨的置灰限制。
- [ ] **仓储层去割裂评估（须用户确认，遵循 `AGENTS.md` §2）**
  - 涉及 `src/types/{rag,mistake,settings}.ts` 或 Dexie `SCHEMA_VERSION` 升级时必须先说明影响面、获确认，并将「零破坏 E2EE 同步协议（`domain`/`recordId`）兼容」作为前置门槛。
- **验收标准**：双轨在单测中均验证 `customHabits`、L0 合并快照、经禁读锁脱敏的 Top N 长期记忆与工具摘要完整注入；日常轨套用自定义人格、教练轨保持严肃口径；历史压缩无截断残句且顶栏压缩按钮双轨可用。

## Phase 4：大文件拆分、代码去重与性能 / 测试加固

- [ ] **先记录构建基线（统一口径为 Vite 十进制 `kB` / `gzip`）**：动手前运行 `npm run build`，记录入口 JS、`PersonalAgentPane`、`AgentPlanPage`、`ChatWorkspace`、`vendor-mathlive`、`vendor-pdfjs`、`pdf.worker.min`、`renderStudyGuide` 与 PWA precache 体积及日期。
- [ ] **工具层与超大单文件拆分**
  - 将 `personalAgentTools.ts` 按 12 个工具域拆分为独立 handler 模块（对外受控工具入口保持 12 个不变）；抽离与 `toolRegistry.ts` 共享的底层逻辑消除双份 Schema 漂移。
  - 抽离 `ChatWorkspace.tsx` 的流式发送状态机、附件处理与画布联动子模块。
  - 对 `PersonalAgentPane.tsx` 内的重型子弹窗/视图做 `React.lazy` 二次拆包。
- [ ] **合并 `/api/*` 与 `functions/api/*`（先适配再删旧）**
  - 先对比 `api/` 与 `functions/api/` 差异行为；在 `vite.config.ts` 中编写 Node `IncomingMessage` ↔ Web `Request`/`Response` 适配层，**注意 3 个避坑点**：
    1. 保留 **dev-only Ollama / 私有网段放行开关**（`functions/api/chat.ts` 默认拦截 `localhost`/`127.0.0.1`/私网，云端保持严格拦截）。
    2. `/api/chat` 适配器必须流式读取 `webResponse.body.getReader()` + `res.write`/`flush()` 并挂接 `req.on('close')` 中止，**严禁复用 `webResponse.text()` 缓冲整包**。
    3. 删除旧 `api/` 前先将 `tests/cnSearch.test.ts:3` 的导入迁移至 `../functions/api/search.ts`。
- [ ] **PWA 预缓存瘦身（兼顾 Local-First 离线承诺）**（`vite.config.ts`）
  - 除 `vendor-mathlive`、`vendor-pdfjs`、`renderStudyGuide` 外，**必须一并将体积最大的 `**/pdf.worker*.mjs`（实测 1,242 kB）与 `mathlive-fonts/**`（20 个 `.woff2`）加入 `globIgnores`**，避免留下孤立预缓存。
  - 配置 Workbox `runtimeCaching`（`CacheFirst` + `expiration.maxEntries` 防止旧哈希大文件长期堆积）。
  - 离线降级除了 UI 提示外，同步监听 `vite:preloadError` 或在 `React.lazy` 外包可恢复 ErrorBoundary，防止未缓存懒包离线打开白屏。
- [ ] **补齐 375px 移动端 UI 防线（零新增依赖，暂不引入 Playwright）**
  - 新增 `scripts/cdp-smoke.mjs`（无头 Chrome/Edge + Node 内置 WebSocket，支持 `CHROME_PATH` 与 Windows 常见路径探测），覆盖宽矩阵横向滚动、回底按钮不遮挡公式。
  - 静态规则已在 Phase 1 并入 `npm test`（`tests/securityAndLearning.test.ts`）。
- [ ] **开源前卫生收口（若未来计划公开仓库）**
  - 泛化 `SEU` / `D:\seu` 命中（保持导入格式向后兼容；`katexStyles.generated.ts` 只改生成源）。
  - 复核并更新 `docs/screenshots/01.png`～`06.png`；公开前使用 `git-filter-repo --mailmap` 清洗历史提交邮箱。
- **验收标准**：`PersonalAgentPane` 主 chunk 体积严格低于基线；入口 JS 维持在 `110 kB gzip` 以内；PWA precache 显著低于基线且首次使用重型模块后断网可复开；`scripts/cdp-smoke.mjs` 375px 烟测与静态规则检查全部通过。
