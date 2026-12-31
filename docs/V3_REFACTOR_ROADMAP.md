# SocraticCalc v3 分阶段重构与优化路线图

> 修订日期：2026-12-31｜基准分支：`main`（`v3-personal` 已获明确授权完成脱敏收口并 fast-forward 并入 `main`；历史课程里程碑标签 `v2.1-course-submission` @ `2fed985` 永久保留不触碰）
> 命名约定：代码、文档与提示词统一使用 `agent` / 个人助手页（PersonalAgent），用户自定义助手昵称由运行时配置渲染，不在文档或代码中硬编码。
> 全局门禁：每个 Phase 完成后均需通过 `npm run typecheck`、`npm test`、`npm run build`（0 错误、全量单测通过），并满足对应 Phase 验收标准。

## 已完成项（无需再做）

- [x] **静默验算提示词修复**：已提交并推送为 `813b72e`（`src/lib/prompts/socratic.ts`、`src/lib/prompts/personalAgent.ts`）。
- [x] **Git 隐私邮箱切换**：local 与 global `user.email` 均已切换为 GitHub `noreply` 地址。
- [x] **同日多套诊断卡防剧透隔离**：已提交并推送为 `9017a0e`（`src/types/coach.ts`、`src/lib/coach/boxScheduler.ts`、`src/components/agent/useCoachTrack.ts`、`src/components/agent/PersonalAgentPane.tsx`、`tests/coachCore.test.ts`）。
- [x] **顶栏重置按钮替换为压缩按钮**：已提交并推送为 `77990c2`；`PersonalAgentPane.tsx` 顶栏改为 `Shrink` 立即压缩按钮并补充单行 `compactTip` 反馈条；「开启新一天（清空对话）」保留在设置面板内；教练轨压缩按钮暂置灰，待 Phase 3 接通。
- [x] **路线图审计同步 & `Microsoft/` 清理**：已提交并推送为 `cd3c68e`。
- [x] **Phase 1（高优先级隐患与红线收口）**：已提交并推送为 `2d49f48`（考前禁读锁依赖倒置与 3 处漏口、备份恢复 10 个教练镜像与同步游标刷新、4 处色彩违规与边界正则单测、文件导出收敛 `exportFile()`、错题本文案修正）。
- [x] **Phase 2（UI / 交互精修与组件拆分）**：已提交并推送为 `ee4de52`（抽出 `AgentPlanPage.tsx` 与 `SharedCoachModals.tsx`、解后复盘卡 `reviewSummary.ts` 按题切段与默认折叠、回底 `↓` 按钮右侧避让公式、侧栏紧凑中文时间与去嵌套按钮）。

## Phase 0：发布切换与仓库卫生（12-30 答辩结束后、获用户显式指令执行）

- [x] **清理未跟踪目录 `Microsoft/`（已在 Step 0 前置完成）**：删除 PowerShell 模块分析缓存目录并在 `.gitignore` 加入 `Microsoft/`。
- [x] **主干合并与基础文档脱敏**：已完成全仓 `SEU` / `D:\seu` / 课程号脱敏、Production 占位文案切换及 `v3-personal` fast-forward 并入 `main`（里程碑标签 `v2.1-course-submission` 保持 `2fed985` 不变）。
- [ ] **Production D1 建库与绑定核验（待维护者在 Cloudflare 控制台核验）**：
  - 在 Cloudflare 新建生产环境 D1 数据库并执行 `migrations/0001_sync.sql`。
  - 在 Cloudflare Pages Production 控制台绑定 `SYNC_DB`（遵循 `AGENTS.md` §5，严禁在仓库新增/修改 `wrangler.toml` / `wrangler.jsonc`）。
- [ ] **后续对外文档深度同步与旧分支清理（暂不执行）**：
  - 完整重写 `README.md`，移除已下线的 `demoMode` 描述、过时目录与旧单测数，补齐 D1 E2EE 同步、三档辅导模式与每日学习教练说明。
  - 清理已合入的 `v2-next`、`feat/*` 旧分支（删除远端分支不可逆，须逐个经用户确认）。
- **验收标准**：线上 `https://socraticcalc.xyz` `/api/sync/pull` 与 `/api/sync/push` 正常响应非 `503`；工作区无未跟踪杂文件。

## Phase 2.5：个人助手（`agent`）内响应式计划栏与体验收口（增量优化，不回退 `ee4de52`）

- [x] **从侧栏移除独立「今日计划」入口，收归 `agent` 内部响应式双形态**
  - **保留 `ee4de52` 全部有效成果**：不整包回退 `ee4de52`，直接复用已抽出的 `AgentPlanPage.tsx`、`SharedCoachModals.tsx`、侧栏紧凑时间、回底按钮定位与 `reviewSummary.ts` 优化。
  - **侧栏减负**：从 `BASE_TABS`（桌面侧栏与移动端左侧抽屉）移除独立的 `plan` 一级导航项；保留 `plan` 路由/工具调用/快捷键跳转的向后兼容（触发打开 `plan` 时自动切至 `agent` 并展开计划面板/视图）。
  - **桌面宽屏（`>= lg` / `1024px`）**：在 `PersonalAgentPane.tsx` 恢复「左对话 + 右侧独立滚动计划栏（约 `360px` 宽）」同屏并排工作台；顶栏右上角提供折叠/展开计划栏按钮（持久化开关状态）；计划栏展开时自动隐藏顶栏冗余的摘要行与 `Ctrl+K 抽屉` 提示，收起时恢复紧凑摘要条并支持一键展开。
  - **移动端 / 窄屏（`< lg`）**：不把计划卡片堆在对话顶部；默认只显示纯净对话流，通过顶栏轻量切换（`对话 | 今日计划` 或紧凑摘要入口）切入全屏计划视图；点击「晚间汇报」或细化计划动作时自动切回对话视图并带入草稿。
- [x] **顺手优化（低风险、高收益）**
  - **消除双份状态重复查询**：为 `AgentPlanPage` 增加紧凑侧栏模式（`layout="sidebar" | "page"`）并支持复用父级 `PersonalAgentPane` 的共享 `coach` / `studyPlan` 状态（或通过回调即时同步），避免桌面同屏时维护两份独立 `useCoachTrack` 实例导致状态不同步。
  - **跨午夜 `todayKey` 自动刷新**：修复 `AgentPlanPage.tsx` 中 `useMemo(() => getLocalDateKey(), [])` 跨 00:00 不刷新的问题，结合 `visibilitychange` 监听在跨日后自动更新今日日期键与倒计时。
- **验收标准**：桌面宽屏 `agent` 页支持对话与今日计划同屏并排且可一键收起/展开，勾选学习盒或新增待办双侧实时同步；375px 手机端对话区无挤压且可单屏切换计划视图；侧栏移除独立「今日计划」后 `PERSONAL_AGENT_TOOLS.length === 12` 保持不变。

## Phase 3：Agent 管家上下文管道统一

- [x] **先产出上下文注入对照表，再统一「核心底座 + 轨道增量」模型**
  - 先列清 `日常` 轨与 `本周教练 Wxx` 轨各自注入的快照、工具与预算，再重构 `src/lib/agent/personalAgentRunner.ts`、`personalAgentContext.ts`、`src/lib/prompts/personalAgent.ts`、`coachContextBuilder.ts`。
  - **事实共享、语气分轨**：双轨共享 `customHabits` + 统一 L0 快照 + 真正接入并自动注入经 `exam_locks` 脱敏的 `memoryRepo` 长期记忆 Top N（复用 `recallRelevantMemories` / `formatMemoryPromptLines`，并为各区设明确字数/条数配额防 Prompt 膨胀）。
  - **语气策略**：**日常轨**套用用户自定义人格与称呼；**本周教练 Wxx 轨**保持严肃、克制、重证据的考前教练口径。
- [x] **双轨共用历史窗口与滚动压缩管道**
  - 教练轨告别 `personalAgentRunner.ts:148` 的 `history.slice(-14)` 纯文本硬截，统一走 `preparePersonalAgentContext`。
  - **类型扩展**：`CoachWeeklyThreadMeta`（`src/types/coach.ts`）需增补可选 `contextSummary` 与 `summarizedCount` 字段，并同步更新 `coachRepo.ts` 持久化、滚周清空、`syncApplyRemote.ts` 合并与 `AgentPersonaSettingsView.tsx` 联动展示。
  - **摘要整块淘汰避坑**：`summarizeEvictedAgentMessages` 淘汰前须先把 `previousSummary` 按 `' | '` 拆回独立旧块，防止超 320 字时一次性抹光历史摘要。
  - 解除顶栏压缩按钮在教练轨的置灰限制。
- [ ] **仓储层去割裂评估（须用户确认，遵循 `AGENTS.md` §2）**
  - 涉及 `src/types/{rag,mistake,settings}.ts` 或 Dexie `SCHEMA_VERSION` 升级时必须先说明影响面、获确认，并将「零破坏 E2EE 同步协议（`domain`/`recordId`）兼容」作为前置门槛。
- **验收标准**：双轨在单测中均验证 `customHabits`、L0 合并快照、经禁读锁脱敏的 Top N 长期记忆与工具摘要完整注入；日常轨套用自定义人格、教练轨保持严肃口径；历史压缩无截断残句且顶栏压缩按钮双轨可用。

## Phase 4：大文件拆分、代码去重与性能 / 测试加固

- [x] **先记录构建基线（统一口径为 Vite 十进制 `kB` / `gzip`）**：Phase 3 构建基线已记录（`index`: `328.72 kB / 106.79 kB gzip`、`PersonalAgentPane`: `237.45 kB / 76.05 kB gzip`、`AgentPlanPage`: `26.05 kB / 7.39 kB gzip`、`ChatWorkspace`: `162.11 kB / 47.52 kB gzip`、PWA precache: `117 entries / 5555.67 KiB`）。
- [ ] **工具层与超大单文件拆分**
  - 将 `personalAgentTools.ts` 按 12 个工具域拆分为独立 handler 模块（对外受控工具入口保持 12 个不变）；抽离与 `toolRegistry.ts` 共享的底层逻辑消除双份 Schema 漂移。
  - 抽离 `ChatWorkspace.tsx` 的流式发送状态机、附件处理与画布联动子模块。
  - 对 `PersonalAgentPane.tsx` 内的重型子弹窗/视图做 `React.lazy` 二次拆包。
- [x] **合并 `/api/*` 与 `functions/api/*`（先适配再删旧）**
  - 已合并至 `functions/api/{chat,search}.ts` 并删除旧 `api/` 目录与 `tsconfig.json` 引用；`vite.config.ts` 中间件直接复用 `handleChatProxyPost` 与 `searchPost`：
    1. 保留 **dev-only Ollama / 私有网段放行开关**（`allowPrivateUpstream: true` 仅限 Vite dev，Cloudflare Pages `onRequestPost` 固定 `false`）。
    2. `/api/chat` 适配器通过 `pipeWebResponseToNode` 流式读取 `webResponse.body.getReader()` + `res.write`/`flush()` 并挂接 `req.on('close')`/`res.on('close')` 中止，零整包缓冲。
    3. 已将 `tests/cnSearch.test.ts:3` 迁移至 `../functions/api/search.ts` 并补齐 `allowPrivateUpstream` 单测。
- [x] **PWA 预缓存瘦身（兼顾 Local-First 离线承诺）**（`vite.config.ts`）
  - 已将 `**/pdf.worker*.mjs`、`**/mathlive-fonts/**`、`**/vendor-mathlive-*.js`、`**/vendor-pdfjs-*.js`、`**/renderStudyGuide-*.js` 加入 `globIgnores`，precache 降至 `93 entries (2367.36 KiB)`（**-57.4%**）。
  - 已配置 Workbox `runtimeCaching`（`CacheFirst` + `expiration.maxEntries`）。
  - 已新增 `src/lib/pwa/preloadGuard.ts`（监听 `vite:preloadError`）与 `src/components/common/ChunkErrorBoundary.tsx`（离线未缓存可恢复兜底提示）。
- [x] **补齐 375px 移动端 UI 防线（零新增依赖，暂不引入 Playwright）**
  - 已新增 `scripts/cdp-smoke.mjs`（无头 Chrome/Edge + Node 内置 WebSocket，支持 `CHROME_PATH` 与 Windows 常见路径探测），实测 9/9 通过（桌面 1440×900 + 移动 375×812 宽矩阵横向滚动、回底按钮不遮挡公式）。
  - 静态规则已在 Phase 1 并入 `npm test`（`tests/securityAndLearning.test.ts`）。
- [ ] **开源前卫生收口（若未来计划公开仓库）**
  - [x] 泛化 `SEU` / `D:\seu` / 课程号命中（保持导入格式、内部标识 `seu_snapshot` / `seu-exam-` / Tab `id: 'seu'` 与文件名向后兼容；`katexStyles.generated.ts` 为 base64 字体随机子串不触碰）。
  - [ ] 复核并更新 `docs/screenshots/01.png`～`06.png`；公开前使用 `git-filter-repo --mailmap` 清洗历史提交邮箱。
- **验收标准**：`PersonalAgentPane` 主 chunk 体积严格低于基线；入口 JS 维持在 `110 kB gzip` 以内（实测 `108.54 kB gzip`）；PWA precache 显著低于基线（`5555.67 KiB -> 2367.36 KiB`）且首次使用重型模块后断网可复开；`scripts/cdp-smoke.mjs` 375px 烟测与静态规则检查全部通过。

## Phase 4.5：UI、交互与动效精修（P0 → P1 → P2）

- [x] **P0 核心交互与防误触修复**
  - 移除 `PersonalAgentPane.tsx` 移动端冗余的 `[对话 | 今日计划]` 切换气泡，仅保留上方单一紧凑状态栏入口（计划视图下切换为「`← 返回对话`」，不重复显示两排统计数字）。
  - `AgentPendingConfirmBar.tsx` 底部主操作改为 1:1 等宽双按钮（`grid grid-cols-2 gap-2`，取消在左、确认在右），并同步为 `AgentToolEventsList.tsx` 内联确认卡片「取消」补齐轻量描边与等宽平衡布局，降低单手误触风险。
  - 移动端 44px 顶栏（`App.tsx`）仅在 `chat` 页显示会话标题（消除其余自带 `<h1>` 板块页的重复小字）；非 `chat` / `home` 页面右上角 `+ 新建` 降级为与 `agent`/外观同尺寸（`h-8 w-8 rounded-xl`）的描边图标按钮。
- [x] **P1 移动端首屏密度与动效手感升级**
  - `NotebookView.tsx` 移除与顶部 `学案工坊` Tab 重复的 `去生成学案` 深色主按钮，改为勾选后在多选条展示「用已选 N 题生成学案」；移动端 `< md` 将学科/状态筛选与导入/导出备份收入 `.sc-collapse` 折叠面板（带激活筛选计数角标），并减少首屏连续横贯通栏分割线。
  - `App.tsx` 移动端左侧抽屉改为常驻挂载 + `translate-x` / 遮罩 `opacity` 双向平滑过渡（关闭时 `pointer-events-none` + `aria-hidden` + `inert`）。
  - `src/index.css` 新增 `.sc-pressable` 与按钮 `active:scale-[0.98]` 触屏按压微反馈（严格尊重 `prefers-reduced-motion`）；`AgentPendingConfirmBar` 多条确认展开区复用 `.sc-collapse`。
- [x] **P2 卡片排版呼吸感**
  - `NotebookView.tsx` 错题长标题调整为 `leading-snug`，标签行增加 `mt-2` 呼吸间距。
- **验收标准**：`typecheck`、`npm test`、`npm run build` 及更新后的 `scripts/cdp-smoke.mjs`（含常驻抽屉开合、顶栏极简、agent 单入口切换、错题本折叠筛选与去重 CTA）全部 0 报错通过。

## Phase 4.6：自定义字体作用域与其余核心页 375px 巡检精修

- [x] **自定义字体作用域开关（向后兼容，不动 `SCHEMA_VERSION`）**
  - `src/types/personalization.ts` 与 `src/lib/theme/appearanceStorage.ts`：新增可选字段 `customFontScope?: 'reading' | 'reading-display' | 'global'`（默认 `'reading'`）及 `normalizeCustomFontScope` 白名单校验回退；`applyAppearanceToDocument` 仅在配置了本机或上传自定义字体时按作用域写入 `--font-reading` / `--font-display` / `--font-ui`，未配置或清除自定义字体时立即移除 `--font-display` 与 `--font-ui` 行内覆盖。
  - `src/index.css`：`body` 改用 `var(--font-ui, ...)`，保持 KaTeX 数学公式与代码块独立字体不受影响。
  - `PersonalizationPopover.tsx`：自定义字体区新增紧凑三段切换（`仅正文` | `正文+标题` | `全局界面`，带 `.sc-pressable`），并补齐 `tests/corePureLogic.test.ts` 单元测试覆盖三种作用域、非法值回退与清除重置。
- [x] **其余 4 个核心页面 375px 移动端首屏瘦身与交互统一**
  - **真题库（`ExamBankView.tsx`）**：页头 `本地离线存储` 统一为 `本地优先存储`；分段切换、返回列表与 `追加切题` 补齐 `.sc-pressable`。
  - **抽认卡（`FlashcardView.tsx`）**：移动端卡组切换条改为单行横向轻滑（`flex-nowrap overflow-x-auto sm:inline-flex sm:flex-wrap`），隐藏页头冗余 `轻点卡片翻转` 提示，主要按钮统一补 `.sc-pressable`。
  - **长期记忆（`MemoryPanelView.tsx`）**：移动端精简配额括号说明与 `安全边界` 段落；搜索框与学科筛选收入 `.sc-collapse` 折叠面板（带激活计数角标），保留类型 Tab 与 `新增记忆` 直达；开关/按钮补 `.sc-pressable`，提示条补 `.sc-popover-enter`。
  - **创造工坊（`CreatorStudioView.tsx`）**：移动端隐藏副标题冗长的三段 KB 配额参数（桌面保留完整显示），分区 Tab 与 `新增学习方向` 补 `.sc-pressable`，提示条补 `.sc-popover-enter`。
- **验收标准**：`npm run typecheck`、`npm test`、`npm run build` 与扩展后的 `node scripts/cdp-smoke.mjs`（含 375px 下 `rag`、`flashcards`、`memory`、`studio` 零横向溢出、长期记忆折叠筛选及外观弹层作用域三段开关）全部 0 报错通过。

## Phase 4.7：移动端实测 5 项修复与体验升级

- [x] **任务 1：修复诊断题日期归属错位 Bug**
  - `src/lib/coach/boxScheduler.ts` 新增 `resolveDiagnosticTargetDateKey(rawText, messageDateKey)`（优先解析 `【YYYY-MM-DD计划】` 并校验日期合法性，兜底 `addDaysToDateKey(messageDateKey, 1)`）与 `resolveDiagnosticCardInitialStateWithFallback`（目标日未命中时仅只读回退旧逻辑写在前一日的记录，不串到同日新卡）。
  - `src/components/agent/CoachDiagnosticCard.tsx` 提交按钮与已保存徽章显式标注目标日期（`写入/更新 MM-DD 实际` / `已同步写入 MM-DD 实际`）。
  - `src/lib/coach/coachRepo.ts` 抽出 `submitCoachDiagnosticsForDate`，提交诊断分保留原 `actual.submitted` 不提前置 `true`（避免白天做完诊断后当晚 21:00 主页跳过晚间汇报提醒）。
- [x] **任务 2：同步诊断题至计划页「今日学习盒」与专注弹窗**
  - `src/types/coach.ts` 新增向后兼容可选字段 `CoachJournalRecord.diagnosticPrompt`（不升级 `SCHEMA_VERSION`）；`src/lib/sync/mergeEngine.ts` 补齐 `diagnosticPrompt` 独立时间戳合并与 `isFreshDefaultCoachJournal` 识别。
  - `src/lib/coach/coachRepo.ts`、`useCoachTrack.ts`、`PersonalAgentPane.tsx` 实时落盘并自动补写今日缺失的 `diagnosticPrompt` 快照。
  - `CoachPlanSection.tsx` 在「今日学习盒」新增「今日闭卷诊断（10 分钟）」入口（未完成显示 `▷ 开始诊断`，已完成显示总分徽章），点击唤起 `CoachDiagnosticModal.tsx`（挂入 `SharedCoachModals.tsx` 按需懒加载，复用 `CoachDiagnosticCard` `diagnosticOnly` 专注模式）并与教练轨双向同步。
- [x] **任务 3：修复 PWA 冷启动自定义字体不加载**
  - `src/lib/theme/customFontLoader.ts` 增加并发去重、1 次 300ms 延迟重试、`document.fonts` 校验通过才标记已加载与可读 `console.warn` 日志。
  - `src/App.tsx` 顶层挂载冷启动自动水合（不依赖打开 `PersonalizationPopover`），加载完成后立即按当前 `customFontScope` 重新调用 `applyAppearanceToDocument`。
- [x] **任务 4：删除对话行内防误删二次确认**
  - `src/components/layout/AppSidebar.tsx`（桌面与移动端抽屉）与 `src/components/chat/SessionDrawer.tsx` 均改为行内紧凑二次确认（等宽 `取消` + 红色 `确认删除`，带 `.sc-pressable` 与外部点击 / `Escape` / 切页 / 6s 自动复位），不使用阻塞式 `window.confirm()`。
- [x] **任务 5：复用原传图入口支持手机直连相机拍照（零新增按钮/图标）**
  - `src/lib/ui/mobileFocusGuard.ts` 新增 `shouldUseMobileCaptureMenu`（`< 1024px` 或 `pointer: coarse`）；新建 `src/components/common/MobileMediaCapturePopover.tsx`（Portal 边界夹紧 + `.sc-popover-enter`）。
  - 覆盖解题对话（`ChatWorkspace.tsx`）、个人助手 `agent`（`PersonalAgentPane.tsx` + `AGENT_ATTACHMENT_ACCEPT` 补 `image/*`）、今日主页（`AgentHomeView.tsx`）三处入口，保留桌面端单击直开文件选择器，并在所有文件回调遵循先 `Array.from(files)` 再清空 `e.target.value`。
  - `ExamCropWorkbench.tsx` 保留现有独立「拍照切题」按钮；`ExamBankView.tsx` 仅文本导入不改。
- **验收标准**：`npm run typecheck`、`npm test`、`npm run build` 及 `node scripts/cdp-smoke.mjs`（含主页拍照菜单、侧栏行内删会话二次确认）全部 0 报错通过，独立 commit 并推送 `origin/v3-personal`。
