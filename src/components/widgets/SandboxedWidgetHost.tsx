import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Code2,
  Loader2,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Square
} from 'lucide-react';
import { APPEARANCE_CHANGE_EVENT } from '../../lib/theme/appearanceStorage';
import {
  isWidgetFreshlyInvoked,
  registerActiveWidget,
  unregisterActiveWidget
} from '../../lib/widgets/widgetRuntimeManager';
import {
  buildWidgetSrcdoc,
  readHostThemeSnapshot,
  WIDGET_BRIDGE_VERSION,
  type WidgetSourceBundle
} from '../../lib/widgets/widgetSrcdocBuilder';
import {
  loadWidgetState,
  saveWidgetState
} from '../../lib/widgets/widgetStorage';
import type { WidgetPlugin } from '../../types/plugin';

export type WidgetHostStatus =
  | 'idle'
  | 'loading_source'
  | 'running'
  | 'stopped'
  | 'suspended'
  | 'blocked_navigation'
  | 'error';

export interface SandboxedWidgetHostProps {
  widget: WidgetPlugin;
  instanceKey: string;
  title?: string;
  props?: Record<string, unknown>;
  mode?: 'chat' | 'lab';
  /** 仅在明确允许自动运行（如实验台打开官方内置或本轮新唤起官方内置）时生效；第三方/AI 始终强制点击运行 */
  allowAutoRun?: boolean;
  /** 可选直接注入源码（用于 Dexie pluginData 托管的分屏 Canvas 工件） */
  sourceOverride?: WidgetSourceBundle | null;
  /** 仅官方预置 demoMode Canvas 剧本允许置为 true 以自动运行 */
  trustedDemoAutoRun?: boolean;
  /** auto: 按组件高度自适应；fill: 填满父容器高度（供分屏 Canvas 与内嵌预览卡使用） */
  layout?: 'auto' | 'fill';
  /** card: 独立圆角边框卡片；embedded: 去除冗余外框与圆角 */
  variant?: 'card' | 'embedded';
  /** 隐藏自带顶栏（供 200px 紧凑内嵌预览卡使用） */
  hideHeader?: boolean;
  onInsertLatex?: (latex: string) => void;
  onSendPrompt?: (prompt: string) => void;
  className?: string;
}

const MIN_HEIGHT = 160;
const MAX_HEIGHT = 680;
const HANDSHAKE_TIMEOUT_MS = 3000;
const RESIZE_THROTTLE_MS = 100;
const INSERT_LATEX_COOLDOWN_MS = 500;
const SEND_PROMPT_COOLDOWN_MS = 1500;
const MAX_BRIDGE_TEXT_CHARS = 1000;

function generateInstanceNonce(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `wn_${crypto.randomUUID()}`;
  }
  return `wn_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function clampHeight(raw: unknown, fallback = 360): number {
  const n = typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback;
  return Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.ceil(n)));
}

function mergeProps(
  defaults: Record<string, unknown> | undefined,
  overrides: Record<string, unknown> | undefined
): Record<string, unknown> {
  if (!defaults && !overrides) return {};
  return { ...(defaults ?? {}), ...(overrides ?? {}) };
}

export const SandboxedWidgetHost: React.FC<SandboxedWidgetHostProps> = React.memo(
  ({
    widget,
    instanceKey,
    title,
    props: runtimeProps,
    mode = 'chat',
    allowAutoRun = true,
    sourceOverride,
    trustedDemoAutoRun = false,
    layout = 'auto',
    variant = 'card',
    hideHeader = false,
    onInsertLatex,
    onSendPrompt,
    className = ''
  }) => {
    const isFill = layout === 'fill';
    const isEmbedded = variant === 'embedded';
    const isBuiltin = Boolean(widget.builtin) && widget.id.startsWith('builtin-');
    const shouldAutoStart =
      allowAutoRun &&
      ((isBuiltin && (mode === 'lab' || isWidgetFreshlyInvoked(instanceKey))) ||
        trustedDemoAutoRun);

    const [status, setStatus] = useState<WidgetHostStatus>(() =>
      shouldAutoStart ? 'loading_source' : 'idle'
    );
    const [runEpoch, setRunEpoch] = useState(0);
    const [runNonce, setRunNonce] = useState<string>(() => generateInstanceNonce());
    const [source, setSource] = useState<WidgetSourceBundle | null>(() =>
      sourceOverride
        ? sourceOverride
        : isBuiltin
          ? null
          : {
              html: widget.config.html,
              css: widget.config.css ?? '',
              js: widget.config.js ?? ''
            }
    );
    const [iframeHeight, setIframeHeight] = useState<number>(() =>
      clampHeight(widget.config.defaultHeight, 360)
    );
    const [handshakeTimedOut, setHandshakeTimedOut] = useState(false);
    const [sourceOpen, setSourceOpen] = useState(false);
    const [activeSourceTab, setActiveSourceTab] = useState<'html' | 'css' | 'js'>(
      'html'
    );
    const [statusMessage, setStatusMessage] = useState<string | null>(null);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);

    const iframeRef = useRef<HTMLIFrameElement | null>(null);
    const lastIframeElRef = useRef<HTMLIFrameElement | null>(null);
    const iframeLoadCountRef = useRef(0);
    const activeNonceRef = useRef(runNonce);
    const handshakeTimerRef = useRef<number | null>(null);
    const lastResizeAtRef = useRef(0);
    const pendingResizeHeightRef = useRef<number | null>(null);
    const resizeTimerRef = useRef<number | null>(null);
    const lastInsertAtRef = useRef(0);
    const lastSendPromptAtRef = useRef(0);
    const isReadyRef = useRef(false);
    const runtimeId = useMemo(
      () => `${widget.id}::${instanceKey}`,
      [instanceKey, widget.id]
    );

    useEffect(() => {
      activeNonceRef.current = runNonce;
    }, [runNonce]);

    const stableProps = useMemo(
      () => mergeProps(widget.config.defaultProps, runtimeProps),
      [runtimeProps, widget.config.defaultProps]
    );
    const stablePropsJson = useMemo(
      () => JSON.stringify(stableProps),
      [stableProps]
    );

    const clearHandshakeTimer = useCallback(() => {
      if (handshakeTimerRef.current !== null) {
        window.clearTimeout(handshakeTimerRef.current);
        handshakeTimerRef.current = null;
      }
    }, [isFill]);

    const ensureSourceLoaded = useCallback(async (): Promise<WidgetSourceBundle | null> => {
      if (sourceOverride) {
        setSource(sourceOverride);
        return sourceOverride;
      }
      if (!isBuiltin) {
        const direct: WidgetSourceBundle = {
          html: widget.config.html,
          css: widget.config.css ?? '',
          js: widget.config.js ?? ''
        };
        setSource(direct);
        return direct;
      }
      if (source) return source;
      const { loadBuiltinWidgetSource } = await import(
        '../../lib/widgets/builtinWidgetLoader'
      );
      const loaded = await loadBuiltinWidgetSource(widget.id);
      if (!loaded) {
        setErrorMessage('未找到对应的官方内置组件源码。');
        setStatus('error');
        return null;
      }
      setSource(loaded);
      return loaded;
    }, [isBuiltin, source, sourceOverride, widget.config.css, widget.config.html, widget.config.js, widget.id]);

    const startWidget = useCallback(async () => {
      clearHandshakeTimer();
      setErrorMessage(null);
      setStatusMessage(null);
      setHandshakeTimedOut(false);
      isReadyRef.current = false;
      iframeLoadCountRef.current = 0;
      lastIframeElRef.current = null;

      const loaded = await ensureSourceLoaded();
      if (!loaded) return;

      const nextNonce = generateInstanceNonce();
      activeNonceRef.current = nextNonce;
      setRunNonce(nextNonce);
      setRunEpoch((prev) => prev + 1);
      setStatus('running');
    }, [clearHandshakeTimer, ensureSourceLoaded]);

    const stopWidget = useCallback(() => {
      clearHandshakeTimer();
      isReadyRef.current = false;
      unregisterActiveWidget(runtimeId);
      setHandshakeTimedOut(false);
      setStatus('stopped');
      setStatusMessage('组件已停止运行，可点击「重新运行」再次启动。');
    }, [clearHandshakeTimer, runtimeId]);

    // 首次自动加载官方内置组件（仅 allowAutoRun && isBuiltin && (lab || freshlyInvoked)）
    const autoStartedRef = useRef(false);
    useEffect(() => {
      if (!shouldAutoStart || autoStartedRef.current) return;
      autoStartedRef.current = true;
      void startWidget();
    }, [shouldAutoStart, startWidget]);

    // 同步全局活跃实例管理器（上限 3 个，超出自动挂起最早实例）
    useEffect(() => {
      if (status !== 'running') {
        unregisterActiveWidget(runtimeId);
        return;
      }
      registerActiveWidget(runtimeId, () => {
        clearHandshakeTimer();
        isReadyRef.current = false;
        setHandshakeTimedOut(false);
        setStatus('suspended');
        setStatusMessage(
          '同时在线的交互组件已达上限（3 个），此组件已自动挂起。'
        );
      });
      return () => {
        unregisterActiveWidget(runtimeId);
      };
    }, [clearHandshakeTimer, runtimeId, status]);

    // 3s 握手超时兜底提示
    useEffect(() => {
      clearHandshakeTimer();
      if (status !== 'running') return;
      handshakeTimerRef.current = window.setTimeout(() => {
        if (!isReadyRef.current) {
          setHandshakeTimedOut(true);
        }
      }, HANDSHAKE_TIMEOUT_MS);
      return clearHandshakeTimer;
    }, [clearHandshakeTimer, runEpoch, status]);

    // 清理 resize 节流定时器
    useEffect(() => {
      return () => {
        if (resizeTimerRef.current !== null) {
          window.clearTimeout(resizeTimerRef.current);
          resizeTimerRef.current = null;
        }
      };
    }, [isFill]);

    // srcdoc 仅在 [source, stablePropsJson, runNonce, runEpoch] 变化时拼装，严禁随主题切换重建
    const builtSrcdoc = useMemo(() => {
      if (!source || status !== 'running') return null;
      return buildWidgetSrcdoc({
        source,
        nonce: runNonce,
        theme: readHostThemeSnapshot(),
        props: JSON.parse(stablePropsJson) as Record<string, unknown>,
        allowSendPrompt: mode !== 'lab',
        defaultHeight: widget.config.defaultHeight
      });
    }, [mode, runEpoch, runNonce, source, stablePropsJson, status, widget.config.defaultHeight]);

    // 宿主主题变更时仅通过 postMessage 下发 THEME_CHANGE，绝不重载 iframe
    useEffect(() => {
      if (status !== 'running') return;
      const handleThemeChange = () => {
        const win = iframeRef.current?.contentWindow;
        if (!win) return;
        win.postMessage(
          {
            bridge: WIDGET_BRIDGE_VERSION,
            nonce: activeNonceRef.current,
            type: 'THEME_CHANGE',
            payload: readHostThemeSnapshot()
          },
          '*'
        );
      };
      window.addEventListener(APPEARANCE_CHANGE_EVENT, handleThemeChange);
      return () => {
        window.removeEventListener(APPEARANCE_CHANGE_EVENT, handleThemeChange);
      };
    }, [status]);

    const applyThrottledResize = useCallback((nextHeightRaw: unknown) => {
      if (isFill) return;
      const clamped = clampHeight(nextHeightRaw, 360);
      const now = Date.now();
      const elapsed = now - lastResizeAtRef.current;
      if (elapsed >= RESIZE_THROTTLE_MS) {
        lastResizeAtRef.current = now;
        setIframeHeight(clamped);
        return;
      }
      pendingResizeHeightRef.current = clamped;
      if (resizeTimerRef.current === null) {
        resizeTimerRef.current = window.setTimeout(() => {
          resizeTimerRef.current = null;
          lastResizeAtRef.current = Date.now();
          if (pendingResizeHeightRef.current !== null) {
            setIframeHeight(pendingResizeHeightRef.current);
            pendingResizeHeightRef.current = null;
          }
        }, RESIZE_THROTTLE_MS - elapsed);
      }
    }, [isFill]);

    // 安全 postMessage 监听与逐类型校验
    useEffect(() => {
      if (status !== 'running') return;

      const handleMessage = (event: MessageEvent) => {
        const iframeWin = iframeRef.current?.contentWindow;
        if (!iframeWin || event.source !== iframeWin) return;
        const data = event.data as Record<string, unknown> | null;
        if (!data || typeof data !== 'object') return;
        if (data.bridge !== WIDGET_BRIDGE_VERSION) return;
        if (data.nonce !== activeNonceRef.current) return;

        const msgType = data.type;
        const payload =
          data.payload && typeof data.payload === 'object' && !Array.isArray(data.payload)
            ? (data.payload as Record<string, unknown>)
            : {};

        if (msgType === 'READY') {
          isReadyRef.current = true;
          clearHandshakeTimer();
          setHandshakeTimedOut(false);
          if (payload.height !== undefined) {
            applyThrottledResize(payload.height);
          }
          void loadWidgetState(widget.id, instanceKey).then((savedState) => {
            const targetWin = iframeRef.current?.contentWindow;
            if (!targetWin || activeNonceRef.current !== runNonce) return;
            targetWin.postMessage(
              {
                bridge: WIDGET_BRIDGE_VERSION,
                nonce: activeNonceRef.current,
                type: 'INIT',
                payload: {
                  theme: readHostThemeSnapshot(),
                  props: JSON.parse(stablePropsJson) as Record<string, unknown>,
                  state: savedState
                }
              },
              '*'
            );
          });
          return;
        }

        if (msgType === 'RESIZE') {
          applyThrottledResize(payload.height);
          return;
        }

        if (msgType === 'INSERT_LATEX') {
          if (typeof payload.latex !== 'string') return;
          const latex = payload.latex.slice(0, MAX_BRIDGE_TEXT_CHARS).trim();
          if (!latex) return;
          const now = Date.now();
          if (now - lastInsertAtRef.current < INSERT_LATEX_COOLDOWN_MS) {
            return;
          }
          lastInsertAtRef.current = now;
          onInsertLatex?.(latex);
          return;
        }

        if (msgType === 'SEND_PROMPT') {
          if (mode === 'lab') return;
          if (typeof payload.prompt !== 'string') return;
          const prompt = payload.prompt.slice(0, MAX_BRIDGE_TEXT_CHARS).trim();
          if (!prompt) return;
          const now = Date.now();
          if (now - lastSendPromptAtRef.current < SEND_PROMPT_COOLDOWN_MS) {
            return;
          }
          lastSendPromptAtRef.current = now;
          onSendPrompt?.(prompt);
          return;
        }

        if (msgType === 'SAVE_STATE') {
          void saveWidgetState(widget.id, instanceKey, payload.state).then(
            (res) => {
              if (!res.ok) {
                setStatusMessage(res.error);
              }
              const targetWin = iframeRef.current?.contentWindow;
              if (!targetWin) return;
              targetWin.postMessage(
                {
                  bridge: WIDGET_BRIDGE_VERSION,
                  nonce: activeNonceRef.current,
                  type: 'SAVE_STATE_ACK',
                  payload: res
                },
                '*'
              );
            }
          );
        }
      };

      window.addEventListener('message', handleMessage);
      return () => {
        window.removeEventListener('message', handleMessage);
      };
    }, [
      applyThrottledResize,
      clearHandshakeTimer,
      instanceKey,
      mode,
      onInsertLatex,
      onSendPrompt,
      runNonce,
      stablePropsJson,
      status,
      widget.id
    ]);

    // 二次 load 自导航拦截：按 DOM 元素引用重置计数，避免 StrictMode 或主动重跑误杀
    const handleIframeLoad = useCallback(() => {
      const el = iframeRef.current;
      if (!el) return;
      if (lastIframeElRef.current !== el) {
        lastIframeElRef.current = el;
        iframeLoadCountRef.current = 0;
      }
      iframeLoadCountRef.current += 1;
      if (iframeLoadCountRef.current >= 2) {
        clearHandshakeTimer();
        isReadyRef.current = false;
        unregisterActiveWidget(runtimeId);
        setHandshakeTimedOut(false);
        setStatus('blocked_navigation');
        setStatusMessage(
          '安全拦截：检测到组件尝试触发页面跳转/自导航（二次 load），已立即卸载销毁沙箱实例。'
        );
      }
    }, [clearHandshakeTimer, runtimeId]);

    const handleToggleSource = useCallback(async () => {
      if (!sourceOpen && !source) {
        await ensureSourceLoaded();
      }
      setSourceOpen((prev) => !prev);
    }, [ensureSourceLoaded, source, sourceOpen]);

    const displayTitle = title?.trim() || widget.name;
    const isRunning = status === 'running';

    return (
      <section
        data-widget-host="true"
        data-widget-id={widget.id}
        data-widget-instance={instanceKey}
        data-widget-status={status}
        data-widget-run-epoch={runEpoch}
        className={`w-full min-w-0 overflow-hidden bg-canvas ${
          isEmbedded
            ? 'rounded-none border-0 shadow-none'
            : 'rounded-2xl border border-ink/15 shadow-sm'
        } ${isFill ? 'flex h-full min-h-0 flex-col' : ''} ${className}`}
      >
        {/* 头部栏 */}
        {!hideHeader && (
          <div
            className={`flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-ink/10 ${
              isEmbedded ? 'bg-surface/55 px-2.5 py-1.5' : 'bg-surface/80 px-3 py-2'
            }`}
          >
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              {isBuiltin ? (
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              )}
              {!isEmbedded && (
                <span className="truncate text-xs font-semibold text-ink">
                  {displayTitle}
                </span>
              )}
              <span
                className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                  isBuiltin
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                }`}
              >
                {isBuiltin ? '官方沙箱' : '第三方沙箱'}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                data-widget-source-btn={widget.id}
                onClick={() => void handleToggleSource()}
                className="inline-flex items-center gap-1 rounded-lg border border-ink/15 bg-canvas px-2 py-1 text-[11px] font-medium text-muted transition-colors hover:text-ink"
              >
                <Code2 className="h-3 w-3" />
                <span>{sourceOpen ? '收起源码' : '查看源码'}</span>
              </button>

              {isRunning ? (
                <button
                  type="button"
                  data-widget-stop-btn={widget.id}
                  onClick={stopWidget}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] font-semibold text-rose-700 transition-colors hover:bg-rose-500/20 dark:text-rose-300"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>停止组件</span>
                </button>
              ) : (
                <button
                  type="button"
                  data-widget-run-btn={widget.id}
                  onClick={() => void startWidget()}
                  className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover"
                >
                  {status === 'idle' ? (
                    <>
                      <Play className="h-3 w-3 fill-current" />
                      <span>点击运行</span>
                    </>
                  ) : (
                    <>
                      <RotateCcw className="h-3 w-3" />
                      <span>重新运行</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        )}

        {/* 握手超时提示 */}
        {isRunning && handshakeTimedOut && (
          <div
            role="status"
            data-widget-handshake-timeout="true"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200"
          >
            <div className="flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>组件未响应握手，可点击停止或查看源码</span>
            </div>
            <button
              type="button"
              onClick={stopWidget}
              className="rounded-md border border-amber-500/40 bg-canvas px-2 py-0.5 font-semibold text-amber-800 hover:bg-amber-500/15 dark:text-amber-300"
            >
              停止
            </button>
          </div>
        )}

        {/* 状态/安全拦截提示 */}
        {statusMessage && status !== 'running' && (
          <div
            role={status === 'blocked_navigation' ? 'alert' : 'status'}
            data-widget-alert={status}
            className={`flex items-start gap-2 border-b px-3 py-2 text-[11px] leading-relaxed ${
              status === 'blocked_navigation'
                ? 'border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-200'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200'
            }`}
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{statusMessage}</span>
          </div>
        )}

        {/* 运行期非阻断错误/存储提示 */}
        {statusMessage && status === 'running' && (
          <div className="border-b border-amber-500/25 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-900 dark:text-amber-200">
            {statusMessage}
          </div>
        )}

        {/* 源码审查与诚实威胁模型说明 */}
        {sourceOpen && (
          <div className="border-b border-ink/10 bg-surface/60 p-3 text-[11px]">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg border border-ink/10 bg-canvas p-0.5">
                {(['html', 'css', 'js'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setActiveSourceTab(tab)}
                    className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                      activeSourceTab === tab
                        ? 'bg-accent text-white'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
              <span className="text-[10px] text-muted">
                沙箱隔离：无同源权限 · 首行严格 CSP · 禁用 eval
              </span>
            </div>
            <pre className="max-h-48 overflow-auto rounded-lg border border-ink/10 bg-canvas p-2 font-mono text-[10px] leading-relaxed text-ink/90">
              {source
                ? source[activeSourceTab] || `/* (${activeSourceTab.toUpperCase()} 为空) */`
                : '正在按需加载源码…'}
            </pre>
            <p className="mt-2 text-[10px] leading-relaxed text-muted">
              安全边界说明：宿主通过 <code className="rounded bg-canvas px-1">sandbox=&quot;allow-scripts&quot;</code> 与首行 CSP 物理隔离宿主 localStorage、Dexie 与 API Key，并拦截常规 fetch/表单外发与自导航。但浏览器层面无法 100% 封堵 WebRTC/DNS 预取等侧信道，组件内代码仍可读取其自身 props 与您在组件内的输入，请勿在不可信第三方组件中输入敏感信息。
            </p>
          </div>
        )}

        {/* 主体区域 */}
        {status === 'loading_source' ? (
          <div
            className={`flex items-center justify-center gap-2 bg-canvas px-4 py-8 text-xs text-muted ${
              isFill ? 'min-h-0 flex-1' : ''
            }`}
          >
            <Loader2 className="h-4 w-4 animate-spin text-accent" />
            <span>正在按需加载沙箱交互组件…</span>
          </div>
        ) : status === 'running' && builtSrcdoc ? (
          <div className={`w-full bg-canvas ${isFill ? 'min-h-0 flex-1' : ''}`}>
            <iframe
              key={`${instanceKey}:${runEpoch}`}
              ref={iframeRef}
              title={displayTitle}
              sandbox="allow-scripts"
              srcDoc={builtSrcdoc.srcdoc}
              onLoad={handleIframeLoad}
              style={{
                width: '100%',
                height: isFill ? '100%' : `${iframeHeight}px`,
                border: '0',
                display: 'block'
              }}
              className={isFill ? 'bg-canvas' : 'bg-canvas transition-[height] duration-150'}
            />
          </div>
        ) : status === 'error' ? (
          <div
            className={`flex flex-col items-center justify-center gap-2 bg-canvas px-4 py-6 text-center text-xs text-rose-700 dark:text-rose-300 ${
              isFill ? 'min-h-0 flex-1' : ''
            }`}
          >
            <p>{errorMessage || '组件加载失败。'}</p>
            <button
              type="button"
              onClick={() => void startWidget()}
              className="rounded-xl bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover"
            >
              重新加载
            </button>
          </div>
        ) : (
          <div
            className={`flex flex-col items-center justify-center gap-2 bg-canvas px-4 py-6 text-center ${
              isFill ? 'min-h-0 flex-1' : ''
            }`}
          >
            <p className="max-w-md text-xs leading-relaxed text-muted">
              {status === 'idle'
                ? widget.description || '交互组件已就绪，点击「点击运行」在无同源沙箱中启动。'
                : status === 'suspended'
                  ? '为保障页面流畅度，同时最多保持 3 个沙箱组件在线。点击「重新运行」即可恢复。'
                  : status === 'blocked_navigation'
                    ? '该组件因尝试自导航已被安全销毁。如确认安全，可点击「重新运行」并检查源码。'
                    : '组件已停止运行。'}
            </p>
            <button
              type="button"
              onClick={() => void startWidget()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover"
            >
              {status === 'idle' ? (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>点击运行</span>
                </>
              ) : (
                <>
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>重新运行</span>
                </>
              )}
            </button>
          </div>
        )}
      </section>
    );
  }
);

SandboxedWidgetHost.displayName = 'SandboxedWidgetHost';
