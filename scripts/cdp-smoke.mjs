/**
 * 零依赖原生 CDP 冒烟验证脚本（Node 22 内置 http/fs/net/child_process + 原生 WebSocket）
 * - 自动探测 CHROME_PATH 或 Windows/Linux/macOS 常见 Chrome/Edge 安装路径
 * - 验证构建产物 dist/ 在桌面端（1440×900）与移动端（375×812）无控制台报错及同源请求失败
 * - 覆盖核心 Tab、侧栏无独立 plan 入口、Agent 内响应式计划面板切换、375px 宽矩阵横向滚动与回底按钮不压公式
 */

import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const DIST_DIR = path.resolve(process.cwd(), 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    process.env.EDGE_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe')
      : '',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
  ].filter(Boolean);

  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  throw new Error('未找到 Chrome/Edge 可执行文件，请通过 CHROME_PATH 环境变量指定路径。');
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
    srv.on('error', reject);
  });
}

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const rawUrl = (req.url || '/').split('?')[0];
      const safeRel = path.normalize(decodeURIComponent(rawUrl)).replace(/^(\.\.(\/|\\|$))+/, '');
      let filePath = path.join(rootDir, safeRel === path.sep ? 'index.html' : safeRel);
      if (!filePath.startsWith(rootDir)) {
        res.statusCode = 403;
        res.end('Forbidden');
        return;
      }
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(rootDir, 'index.html');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.statusCode = 200;
      res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
      fs.createReadStream(filePath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCdpTarget(debugPort, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const resp = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      if (resp.ok) {
        const targets = await resp.json();
        const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) return page;
      }
    } catch {
      // retry
    }
    await sleep(150);
  }
  throw new Error(`等待 CDP page target 超时（port ${debugPort}）`);
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const onOpen = () => {
        cleanup();
        resolve();
      };
      const onError = (err) => {
        cleanup();
        reject(err instanceof Error ? err : new Error(String(err)));
      };
      const cleanup = () => {
        this.ws.removeEventListener('open', onOpen);
        this.ws.removeEventListener('error', onError);
      };
      this.ws.addEventListener('open', onOpen);
      this.ws.addEventListener('error', onError);
    });

    this.ws.addEventListener('message', (event) => {
      const data = JSON.parse(String(event.data));
      if (data.id && this.pending.has(data.id)) {
        const { resolve, reject } = this.pending.get(data.id);
        this.pending.delete(data.id);
        if (data.error) {
          reject(new Error(`CDP Error (${data.error.code}): ${data.error.message}`));
        } else {
          resolve(data.result);
        }
        return;
      }
      if (data.method && this.listeners.has(data.method)) {
        for (const fn of this.listeners.get(data.method)) {
          fn(data.params);
        }
      }
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) {
      this.listeners.set(method, []);
    }
    this.listeners.get(method).push(fn);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    if (res.exceptionDetails) {
      throw new Error(
        `页面执行异常: ${res.exceptionDetails.text || JSON.stringify(res.exceptionDetails.exception)}`
      );
    }
    return res.result?.value;
  }

  async waitFor(expression, label, timeoutMs = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const ok = await this.eval(`Boolean(${expression})`);
      if (ok) return;
      await sleep(120);
    }
    throw new Error(`等待条件超时: ${label}`);
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

function assert(cond, message) {
  if (!cond) {
    throw new Error(`断言失败: ${message}`);
  }
}

function buildDemoWideMatrixSession() {
  const now = '2026-12-28T12:00:00.000Z';
  const fillerMsgs = [];
  for (let i = 1; i <= 10; i += 1) {
    fillerMsgs.push({
      id: `smoke_u_${i}`,
      role: 'user',
      text: `第 ${i} 段长对话测试内容：请解释这道矩阵变换与特征值求解的思路。`,
      createdAt: now
    });
    fillerMsgs.push({
      id: `smoke_a_${i}`,
      role: 'assistant',
      text:
        i === 3
          ? '请先观察下面这个 10 列宽矩阵在窄屏下是否能够独立横向滚动：\n\n$$\n\\begin{pmatrix}\n\\frac{a_{1,1}}{1+x^2} & \\frac{a_{1,2}}{2+x^2} & \\frac{a_{1,3}}{3+x^2} & \\frac{a_{1,4}}{4+x^2} & \\frac{a_{1,5}}{5+x^2} & \\frac{a_{1,6}}{6+x^2} & \\frac{a_{1,7}}{7+x^2} & \\frac{a_{1,8}}{8+x^2} \\\\\n\\frac{b_{2,1}}{1+y^2} & \\frac{b_{2,2}}{2+y^2} & \\frac{b_{2,3}}{3+y^2} & \\frac{b_{2,4}}{4+y^2} & \\frac{b_{2,5}}{5+y^2} & \\frac{b_{2,6}}{6+y^2} & \\frac{b_{2,7}}{7+y^2} & \\frac{b_{2,8}}{8+y^2}\n\\end{pmatrix}\n$$\n\n注意第一行和第二行的主元关系。'
          : `第 ${i} 段助手回复：我们先检查已知条件、定义域和行变换步骤，确认没有漏掉边界情况后再进入下一步推导。`,
      createdAt: now
    });
  }
  return [
    {
      id: 'smoke_session_matrix',
      title: '宽矩阵移动端烟测',
      subject: 'linalg',
      subjectId: 'linalg',
      messages: fillerMsgs,
      createdAt: now,
      updatedAt: now
    }
  ];
}

async function run() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error('dist/index.html 不存在，请先运行 npm run build。');
  }

  const browserPath = findBrowserExecutable();
  const debugPort = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-cdp-smoke-'));
  const { server, url: baseUrl } = await startStaticServer(DIST_DIR);

  const browser = spawn(
    browserPath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-extensions',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userDataDir}`,
      'about:blank'
    ],
    { stdio: 'ignore' }
  );

  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  const checks = [];

  let cdp = null;
  try {
    const target = await waitForCdpTarget(debugPort);
    cdp = new CdpClient(target.webSocketDebuggerUrl);
    await cdp.connect();

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');

    cdp.on('Runtime.consoleAPICalled', (params) => {
      if (params.type === 'error') {
        const text = (params.args || [])
          .map((a) => a.value ?? a.description ?? '')
          .join(' ');
        if (!text.includes('chrome-extension://')) {
          consoleErrors.push(text);
        }
      }
    });
    cdp.on('Runtime.exceptionThrown', (params) => {
      pageErrors.push(
        params.exceptionDetails?.text ||
          params.exceptionDetails?.exception?.description ||
          'Unknown exception'
      );
    });
    cdp.on('Network.responseReceived', (params) => {
      const respUrl = params.response?.url || '';
      if (respUrl.startsWith(baseUrl) && params.response.status >= 400) {
        failedRequests.push(`${params.response.status} ${respUrl}`);
      }
    });

    // ==================== 1. 桌面端 1440×900 冒烟 ====================
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false
    });
    await cdp.send('Page.navigate', { url: baseUrl });
    await cdp.waitFor(
      `document.querySelector('[data-app-shell="true"]') && document.querySelector('[data-agent-home-view="true"]')`,
      '桌面端首页挂载'
    );

    const desktopNavCheck = await cdp.eval(`(() => {
      const hasPlan = Boolean(document.querySelector('[data-desktop-sidebar="true"] [data-nav-tab="plan"]'));
      const required = ['home', 'agent', 'notebook', 'rag', 'memory', 'studio'];
      const missing = required.filter(id => !document.querySelector('[data-desktop-sidebar="true"] [data-nav-tab="' + id + '"]'));
      return { hasPlan, missing };
    })()`);
    assert(!desktopNavCheck.hasPlan, '桌面侧栏不应再包含独立 plan 入口');
    assert(
      desktopNavCheck.missing.length === 0,
      `桌面侧栏缺少入口: ${desktopNavCheck.missing.join(',')}`
    );
    checks.push('desktop:sidebar-no-plan-tab');

    // 进入 Agent 工作台并校验右侧 360px 计划栏并排与折叠/展开
    await cdp.eval(`document.querySelector('[data-desktop-sidebar="true"] [data-nav-tab="agent"]').click()`);
    await cdp.waitFor(
      `document.querySelector('[data-personal-agent-pane="true"]') && document.querySelector('[data-agent-desktop-plan-sidebar="true"]')`,
      '桌面端 Agent 与右侧计划栏并排挂载'
    );

    const splitLayout = await cdp.eval(`(() => {
      const pane = document.querySelector('[data-personal-agent-pane="true"]').getBoundingClientRect();
      const side = document.querySelector('[data-agent-desktop-plan-sidebar="true"]').getBoundingClientRect();
      return { paneWidth: pane.width, sideWidth: side.width, sideLeft: side.left, paneRight: pane.right };
    })()`);
    assert(splitLayout.sideWidth >= 320, `桌面右侧计划栏宽度异常: ${splitLayout.sideWidth}`);
    assert(splitLayout.sideLeft >= paneLeftThreshold(splitLayout.paneWidth), '桌面右侧计划栏未并排显示');
    checks.push(`desktop:agent-split-sidebar(${Math.round(splitLayout.sideWidth)}px)`);

    // 折叠计划栏 -> 出现紧凑摘要按钮；再展开
    await cdp.eval(`document.querySelector('[data-agent-plan-panel-toggle="true"]').click()`);
    await cdp.waitFor(
      `!document.querySelector('[data-agent-desktop-plan-sidebar="true"]') && document.querySelector('[data-agent-goto-plan-btn="true"]')`,
      '桌面端计划栏折叠'
    );
    await cdp.eval(`document.querySelector('[data-agent-plan-panel-toggle="true"]').click()`);
    await cdp.waitFor(
      `document.querySelector('[data-agent-desktop-plan-sidebar="true"]')`,
      '桌面端计划栏重新展开'
    );
    checks.push('desktop:agent-plan-toggle');

    // 切换教练轨验证无报错
    await cdp.eval(`document.querySelector('[data-agent-track-coach="true"]').click()`);
    await sleep(250);
    checks.push('desktop:agent-coach-track');

    // 遍历核心 Tab
    for (const tabId of ['notebook', 'rag', 'memory', 'studio', 'home']) {
      await cdp.eval(`document.querySelector('[data-desktop-sidebar="true"] [data-nav-tab="${tabId}"]').click()`);
      await sleep(220);
    }
    checks.push('desktop:core-tabs-loaded');

    // ==================== 2. 移动端 375×812 冒烟 ====================
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 375,
      height: 812,
      deviceScaleFactor: 2,
      mobile: true
    });
    await cdp.send('Page.navigate', { url: baseUrl });
    await cdp.waitFor(
      `document.querySelector('[data-mobile-topbar="true"]') && document.querySelector('[data-agent-home-view="true"]')`,
      '移动端首页挂载'
    );

    const mobileHomeOverflow = await cdp.eval(
      `document.documentElement.scrollWidth`
    );
    assert(mobileHomeOverflow <= 376, `移动端首页存在横向溢出: ${mobileHomeOverflow}`);
    checks.push(`mobile:home-no-overflow(${mobileHomeOverflow}px)`);

    // 校验移动端主页「拍题 / PDF」弹出拍照 + 相册双项悬浮菜单
    await cdp.eval(`document.querySelector('[data-home-media-btn="true"]').click()`);
    await cdp.waitFor(
      `document.querySelector('[data-media-capture-popover="true"] [data-media-capture-camera="true"]') && document.querySelector('[data-media-capture-popover="true"] [data-media-capture-picker="true"]')`,
      '移动端主页拍照悬浮菜单展开'
    );
    await cdp.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await sleep(80);
    await cdp.eval(`document.body.click()`);
    checks.push('mobile:home-camera-capture-popover');

    // 校验 home 顶栏无重复小字且新建按钮为主色
    const mobileHomeTopbar = await cdp.eval(`(() => {
      const hasTitle = Boolean(document.querySelector('[data-mobile-topbar-title="true"]'));
      const newBtnVariant = document.querySelector('[data-mobile-new-chat-btn="true"]')?.getAttribute('data-mobile-new-chat-variant');
      return { hasTitle, newBtnVariant };
    })()`);
    assert(!mobileHomeTopbar.hasTitle, '移动端 home 顶栏不应渲染重复小字标题');
    assert(mobileHomeTopbar.newBtnVariant === 'primary', `home 顶栏新建按钮应为 primary，实测 ${mobileHomeTopbar.newBtnVariant}`);

    // 打开移动抽屉（常驻挂载 + transform 退场过渡）验证无独立 plan 入口并进入 agent
    await cdp.eval(`document.querySelector('[data-mobile-menu-trigger="true"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-mobile-drawer="true"][data-open="true"]')`, '移动端抽屉打开');
    const drawerHasPlan = await cdp.eval(
      `Boolean(document.querySelector('[data-mobile-drawer="true"] [data-nav-tab="plan"]'))`
    );
    assert(!drawerHasPlan, '移动端抽屉不应包含独立 plan 入口');
    await cdp.eval(`document.querySelector('[data-mobile-drawer="true"] [data-nav-tab="agent"]').click()`);
    await cdp.waitFor(
      `document.querySelector('[data-mobile-drawer="true"][data-open="false"]') && document.querySelector('[data-personal-agent-pane="true"]')`,
      '移动端抽屉平滑收起并挂载 Agent'
    );

    const mobileAgentTopCheck = await cdp.eval(`(() => {
      const hasTitle = Boolean(document.querySelector('[data-mobile-topbar-title="true"]'));
      const newBtnVariant = document.querySelector('[data-mobile-new-chat-btn="true"]')?.getAttribute('data-mobile-new-chat-variant');
      const hasOldSwitcher = Boolean(document.querySelector('[data-agent-mobile-view-switcher="true"]'));
      return { hasTitle, newBtnVariant, hasOldSwitcher };
    })()`);
    assert(!mobileAgentTopCheck.hasTitle, '移动端 agent 顶栏不应渲染重复小字标题');
    assert(mobileAgentTopCheck.newBtnVariant === 'icon', `agent 顶栏新建按钮应降级为 icon，实测 ${mobileAgentTopCheck.newBtnVariant}`);
    assert(!mobileAgentTopCheck.hasOldSwitcher, '移动端 agent 不应再显示冗余「对话 | 今日计划」切换气泡');
    checks.push('mobile:topbar-minimal-and-drawer-motion');

    const desktopSideHidden = await cdp.eval(`(() => {
      const el = document.querySelector('[data-agent-desktop-plan-sidebar="true"]');
      if (!el) return true;
      return getComputedStyle(el).display === 'none';
    })()`);
    assert(desktopSideHidden, '375px 移动端不应显示桌面右侧计划栏');

    // 通过单一紧凑状态栏「今日计划 →」切入移动全屏计划视图，并验证顶栏切换为「← 返回对话」
    await cdp.eval(`document.querySelector('[data-agent-goto-plan-btn="true"]').click()`);
    await cdp.waitFor(
      `document.querySelector('[data-agent-mobile-plan-view="true"]') && document.querySelector('[data-agent-mobile-back-chat="true"]') && document.querySelector('[data-coach-quick-report-btn="true"]')`,
      '移动端全屏计划视图挂载'
    );
    const mobilePlanOverflow = await cdp.eval(`document.documentElement.scrollWidth`);
    assert(mobilePlanOverflow <= 376, `移动端计划视图存在横向溢出: ${mobilePlanOverflow}`);

    // 点击晚间汇报自动切回对话并带入草稿
    await cdp.eval(`document.querySelector('[data-coach-quick-report-btn="true"]').click()`);
    await cdp.waitFor(
      `!document.querySelector('[data-agent-mobile-plan-view="true"]') && document.querySelector('[data-personal-agent-input="true"]')?.value?.includes('【今日汇报')`,
      '晚间汇报自动切回对话并带入草稿'
    );
    checks.push('mobile:agent-plan-switch-and-report-handoff');

    // 切入移动端错题本验证：顶栏无标题且新建为 icon、默认折叠筛选面板、无重复「去生成学案」按钮
    await cdp.eval(`document.querySelector('[data-mobile-menu-trigger="true"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-mobile-drawer="true"][data-open="true"]')`, '打开抽屉切往错题本');
    await cdp.eval(`document.querySelector('[data-mobile-drawer="true"] [data-nav-tab="notebook"]').click()`);
    await cdp.waitFor(
      `document.querySelector('[data-notebook-view="true"]') && document.querySelector('[data-notebook-filter-toggle="true"]')`,
      '移动端错题本挂载'
    );
    const notebookCheck = await cdp.eval(`(() => {
      const hasTitle = Boolean(document.querySelector('[data-mobile-topbar-title="true"]'));
      const newBtnVariant = document.querySelector('[data-mobile-new-chat-btn="true"]')?.getAttribute('data-mobile-new-chat-variant');
      const initialOpen = document.querySelector('[data-notebook-mobile-filters="true"]')?.getAttribute('data-open');
      const hasDupGuideBtn = Array.from(document.querySelectorAll('button')).some(b => (b.textContent || '').trim() === '去生成学案');
      return { hasTitle, newBtnVariant, initialOpen, hasDupGuideBtn };
    })()`);
    assert(!notebookCheck.hasTitle, '移动端错题本顶栏不应渲染重复小字标题');
    assert(notebookCheck.newBtnVariant === 'icon', `错题本顶栏新建按钮应降级为 icon，实测 ${notebookCheck.newBtnVariant}`);
    assert(notebookCheck.initialOpen === 'false', `移动端错题本筛选面板初始应折叠，实测 ${notebookCheck.initialOpen}`);
    assert(!notebookCheck.hasDupGuideBtn, '错题本列表工具栏不应再保留重复的「去生成学案」按钮');
    await cdp.eval(`document.querySelector('[data-notebook-filter-toggle="true"]').click()`);
    await cdp.waitFor(
      `document.querySelector('[data-notebook-mobile-filters="true"]')?.getAttribute('data-open') === 'true'`,
      '移动端错题本筛选面板展开'
    );
    checks.push('mobile:notebook-compact-filters-and-deduped-cta');

    // 巡检 375px 下 rag / flashcards / memory / studio 零横向溢出、文案口径与折叠筛选
    const visitMobileTab = async (tabId, waitExpr, label) => {
      await cdp.eval(`document.querySelector('[data-mobile-menu-trigger="true"]').click()`);
      await cdp.waitFor(`document.querySelector('[data-mobile-drawer="true"][data-open="true"]')`, `打开抽屉切往 ${tabId}`);
      await cdp.eval(`document.querySelector('[data-mobile-drawer="true"] [data-nav-tab="${tabId}"]').click()`);
      await cdp.waitFor(waitExpr, label);
      await sleep(180);
      const overflow = await cdp.eval(`document.documentElement.scrollWidth`);
      assert(overflow <= 376, `移动端 ${tabId} 存在横向溢出: ${overflow}`);
      return overflow;
    };

    const ragOverflow = await visitMobileTab(
      'rag',
      `Array.from(document.querySelectorAll('h1')).some(el => el.textContent?.includes('真题库与整卷刷题'))`,
      '移动端真题库挂载'
    );
    const ragCopyCheck = await cdp.eval(`(() => {
      const text = document.body.innerText || '';
      return { hasPreferred: text.includes('本地优先存储'), hasLegacy: text.includes('本地离线存储') };
    })()`);
    assert(ragCopyCheck.hasPreferred && !ragCopyCheck.hasLegacy, `真题库文案未统一为「本地优先存储」: ${JSON.stringify(ragCopyCheck)}`);
    checks.push(`mobile:rag-copy-and-no-overflow(${ragOverflow}px)`);

    const hasFlashcardsNav = await cdp.eval(`Boolean(document.querySelector('[data-mobile-drawer="true"] [data-nav-tab="flashcards"]'))`);
    if (hasFlashcardsNav) {
      const fcOverflow = await visitMobileTab(
        'flashcards',
        `Array.from(document.querySelectorAll('h1')).some(el => el.textContent?.includes('数理抽认卡'))`,
        '移动端抽认卡挂载'
      );
      checks.push(`mobile:flashcards-no-overflow(${fcOverflow}px)`);
    }

    const memOverflow = await visitMobileTab(
      'memory',
      `document.querySelector('[data-memory-panel="true"]') && document.querySelector('[data-memory-filter-toggle="true"]')`,
      '移动端长期记忆挂载'
    );
    const memInitialOpen = await cdp.eval(
      `document.querySelector('[data-memory-mobile-filters="true"]')?.getAttribute('data-open')`
    );
    assert(memInitialOpen === 'false', `移动端长期记忆筛选面板初始应折叠，实测 ${memInitialOpen}`);
    await cdp.eval(`document.querySelector('[data-memory-filter-toggle="true"]').click()`);
    await cdp.waitFor(
      `document.querySelector('[data-memory-mobile-filters="true"]')?.getAttribute('data-open') === 'true'`,
      '移动端长期记忆筛选面板展开'
    );
    checks.push(`mobile:memory-collapsible-filters-no-overflow(${memOverflow}px)`);

    const studioOverflow = await visitMobileTab(
      'studio',
      `document.querySelector('[data-creator-studio-view="true"]')`,
      '移动端创造工坊挂载'
    );
    checks.push(`mobile:studio-no-overflow(${studioOverflow}px)`);

    // 校验外观弹层包含自定义字体作用范围三段开关
    await cdp.eval(`document.querySelector('[data-personalization-trigger="true"]').click()`);
    await cdp.waitFor(
      `document.querySelector('[data-custom-font-scope-group="true"]')`,
      '外观弹层自定义字体作用域开关挂载'
    );
    const scopeBtns = await cdp.eval(
      `Array.from(document.querySelectorAll('[data-custom-font-scope]')).map(el => el.getAttribute('data-custom-font-scope'))`
    );
    assert(
      scopeBtns.includes('reading') && scopeBtns.includes('reading-display') && scopeBtns.includes('global'),
      `自定义字体作用域选项不完整: ${JSON.stringify(scopeBtns)}`
    );
    await cdp.eval(`document.querySelector('[data-personalization-trigger="true"]').click()`);
    checks.push('mobile:personalization-font-scope-switch');

    // 注入宽矩阵长对话会话至 IndexedDB (Dexie) 与 localStorage 镜像，验证 375px 下 .katex-display 横向滚动 & 回底按钮不遮挡公式
    const demoSessions = buildDemoWideMatrixSession();
    await cdp.eval(`(async () => {
      const sessions = ${JSON.stringify(demoSessions)};
      localStorage.setItem('socraticcalc_chat_sessions_v1', JSON.stringify(sessions));
      localStorage.setItem('socraticcalc_active_session_id_v1', 'smoke_session_matrix');
      const dbs = typeof indexedDB.databases === 'function' ? await indexedDB.databases() : [];
      const targetName = (dbs.find(d => d.name && /socratic/i.test(d.name)) || {}).name;
      if (targetName) {
        await new Promise((resolve) => {
          const req = indexedDB.open(targetName);
          req.onsuccess = () => {
            const db = req.result;
            if (db.objectStoreNames.contains('sessions')) {
              const tx = db.transaction('sessions', 'readwrite');
              tx.objectStore('sessions').put(sessions[0]);
              tx.oncomplete = () => { db.close(); resolve(); };
              tx.onerror = () => { db.close(); resolve(); };
            } else {
              db.close();
              resolve();
            }
          };
          req.onerror = () => resolve();
        });
      }
      return true;
    })()`);
    await cdp.send('Page.navigate', { url: baseUrl });
    await cdp.waitFor(`document.querySelector('[data-mobile-menu-trigger="true"]')`, '重载后移动首页挂载');
    await cdp.eval(`document.querySelector('[data-mobile-menu-trigger="true"]').click()`);
    await cdp.waitFor(
      `document.querySelector('[data-mobile-drawer="true"] [data-sidebar-session="smoke_session_matrix"]')`,
      '侧栏出现烟测矩阵会话'
    );
    // 校验侧栏删除会话行内二次确认（点击删除不直接删除，点击取消后复位）
    await cdp.eval(
      `document.querySelector('[data-mobile-drawer="true"] [data-delete-session-btn="smoke_session_matrix"]').click()`
    );
    await cdp.waitFor(
      `document.querySelector('[data-mobile-drawer="true"] [data-session-delete-confirm="smoke_session_matrix"]')`,
      '侧栏出现行内删除二次确认'
    );
    await cdp.eval(
      `document.querySelector('[data-mobile-drawer="true"] [data-session-delete-cancel="smoke_session_matrix"]').click()`
    );
    await cdp.waitFor(
      `!document.querySelector('[data-mobile-drawer="true"] [data-session-delete-confirm="smoke_session_matrix"]') && document.querySelector('[data-mobile-drawer="true"] [data-sidebar-session="smoke_session_matrix"]')`,
      '取消删除后会话保留且复位'
    );
    checks.push('mobile:sidebar-inline-delete-confirm');

    await cdp.eval(
      `document.querySelector('[data-mobile-drawer="true"] [data-sidebar-session="smoke_session_matrix"]').click()`
    );
    await cdp.waitFor(`document.querySelector('.katex-display')`, '宽矩阵 KaTeX 渲染完成', 12000);
    await sleep(300);

    const matrixCheck = await cdp.eval(`(() => {
      const katexList = Array.from(document.querySelectorAll('.katex-display'));
      const scrollable = katexList.some(el => el.scrollWidth > el.clientWidth + 1);
      const docOverflow = document.documentElement.scrollWidth;
      return { count: katexList.length, scrollable, docOverflow };
    })()`);
    assert(matrixCheck.count > 0, '未渲染出 .katex-display 矩阵');
    assert(matrixCheck.scrollable, '375px 下宽矩阵 .katex-display 应可横向滚动');
    assert(matrixCheck.docOverflow <= 376, `宽矩阵撑破根页面横向宽度: ${matrixCheck.docOverflow}`);
    checks.push(`mobile:katex-matrix-scroll(count=${matrixCheck.count},docWidth=${matrixCheck.docOverflow}px)`);

    // 向上滚动触发「回到底部」按钮并校验定位在右侧且不压住可视 .katex-display
    await cdp.eval(`(() => {
      const scroller = Array.from(document.querySelectorAll('div,section,main'))
        .find(el => {
          const st = getComputedStyle(el);
          return (st.overflowY === 'auto' || st.overflowY === 'scroll') &&
            el.scrollHeight > el.clientHeight + 200 &&
            el.querySelector('.katex-display');
        });
      if (!scroller) return false;
      scroller.scrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight - 360);
      scroller.dispatchEvent(new Event('scroll'));
      return true;
    })()`);
    await cdp.waitFor(
      `document.querySelector('[data-scroll-to-bottom-btn="true"]')`,
      '回到底部按钮浮现'
    );

    const btnCheck = await cdp.eval(`(() => {
      const btn = document.querySelector('[data-scroll-to-bottom-btn="true"]').getBoundingClientRect();
      const overlaps = Array.from(document.querySelectorAll('.katex-display')).some(el => {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return false;
        return !(btn.right <= r.left || btn.left >= r.right || btn.bottom <= r.top || btn.top >= r.bottom);
      });
      return { right: btn.right, width: btn.width, overlaps };
    })()`);
    assert(btnCheck.right >= 330, `回到底部按钮未贴右侧: right=${btnCheck.right}`);
    assert(!btnCheck.overlaps, '回到底部按钮遮挡了宽矩阵公式');
    checks.push(`mobile:scroll-bottom-btn-right-clear(right=${Math.round(btnCheck.right)})`);

    assert(consoleErrors.length === 0, `存在控制台错误:\n${consoleErrors.join('\n')}`);
    assert(pageErrors.length === 0, `存在未捕获页面异常:\n${pageErrors.join('\n')}`);
    assert(failedRequests.length === 0, `存在同源失败请求:\n${failedRequests.join('\n')}`);

    console.log(
      JSON.stringify(
        {
          ok: true,
          browser: path.basename(browserPath),
          checksCount: checks.length,
          checks,
          consoleErrors: consoleErrors.length,
          pageErrors: pageErrors.length,
          failedRequests: failedRequests.length
        },
        null,
        2
      )
    );
  } finally {
    cdp?.close();
    try {
      browser.kill();
    } catch {
      // ignore
    }
    server.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

function paneLeftThreshold(paneWidth) {
  return Math.max(0, paneWidth * 0.4);
}

run().catch((err) => {
  console.error('[cdp-smoke] FAILED:', err.message);
  process.exitCode = 1;
});
