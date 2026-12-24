import { validateWidgetHtmlFragment } from '../plugins/pluginRepo';
import type { ThemeMode } from '../../types/personalization';

export const WIDGET_BRIDGE_VERSION = 'socratic-widget-v1';

export const WIDGET_SANDBOX_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; form-action 'none'; base-uri 'none'; frame-src 'none';";

export interface WidgetSourceBundle {
  html: string;
  css?: string;
  js?: string;
}

export interface WidgetThemeSnapshot {
  mode: ThemeMode;
  vars: {
    frame: string;
    canvas: string;
    surface: string;
    ink: string;
    muted: string;
    accent: string;
    accentHover: string;
    accentSoft: string;
    fontReading: string;
  };
}

export interface BuildWidgetSrcdocOptions {
  source: WidgetSourceBundle;
  nonce: string;
  theme: WidgetThemeSnapshot;
  props?: Record<string, unknown>;
  allowSendPrompt: boolean;
  defaultHeight?: number;
}

export interface BuildWidgetSrcdocResult {
  srcdoc: string;
  warning?: string;
}

/**
 * 从当前宿主 DOM 实时读取主题 RGB CSS 变量快照，确保沙箱 iframe 首帧零闪白
 */
export function readHostThemeSnapshot(): WidgetThemeSnapshot {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return {
      mode: 'light',
      vars: {
        frame: '239 235 226',
        canvas: '251 249 245',
        surface: '245 241 232',
        ink: '28 26 23',
        muted: '110 103 94',
        accent: '166 93 55',
        accentHover: '143 78 44',
        accentSoft: '243 230 219',
        fontReading: 'system-ui, sans-serif'
      }
    };
  }
  const root = document.documentElement;
  const style = window.getComputedStyle(root);
  const readVar = (name: string, fallback: string) =>
    style.getPropertyValue(name).trim() || fallback;
  const mode: ThemeMode =
    root.getAttribute('data-theme-mode') === 'dark' ||
    root.classList.contains('dark')
      ? 'dark'
      : 'light';

  return {
    mode,
    vars: {
      frame: readVar('--color-frame', mode === 'dark' ? '20 19 17' : '239 235 226'),
      canvas: readVar('--color-canvas', mode === 'dark' ? '28 27 24' : '251 249 245'),
      surface: readVar('--color-surface', mode === 'dark' ? '36 34 30' : '245 241 232'),
      ink: readVar('--color-ink', mode === 'dark' ? '230 224 214' : '28 26 23'),
      muted: readVar('--color-muted', mode === 'dark' ? '163 155 143' : '110 103 94'),
      accent: readVar('--color-accent', mode === 'dark' ? '208 135 91' : '166 93 55'),
      accentHover: readVar('--color-accent-hover', mode === 'dark' ? '223 153 110' : '143 78 44'),
      accentSoft: readVar('--color-accent-soft', mode === 'dark' ? '51 37 28' : '243 230 219'),
      fontReading: readVar('--font-reading', 'system-ui, sans-serif')
    }
  };
}

function escapeInlineJs(js: string): string {
  return js.replace(/<\/script/gi, '<\\/script');
}

function escapeInlineCss(css: string): string {
  return css.replace(/<\/style/gi, '<\\/style');
}

function escapeInlineJson(value: unknown): string {
  return JSON.stringify(value ?? null)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function buildWidgetSrcdoc(
  options: BuildWidgetSrcdocOptions
): BuildWidgetSrcdocResult {
  const { source, nonce, theme, props, allowSendPrompt, defaultHeight } = options;
  const htmlCheck = validateWidgetHtmlFragment(source.html);
  const warning = htmlCheck.ok ? undefined : htmlCheck.error;

  const safeCss = escapeInlineCss(source.css ?? '');
  const safeJs = escapeInlineJs(source.js ?? '');
  const safeNonceJson = escapeInlineJson(nonce);
  const safeThemeJson = escapeInlineJson(theme);
  const safePropsJson = escapeInlineJson(props ?? {});
  const safeCapsJson = escapeInlineJson({ allowSendPrompt });
  const initialMinH = Math.max(160, Math.min(680, Math.round(defaultHeight ?? 260)));

  const bridgeBootstrap = `(function(){
  var BRIDGE = ${escapeInlineJson(WIDGET_BRIDGE_VERSION)};
  var NONCE = ${safeNonceJson};
  var currentTheme = ${safeThemeJson};
  var currentProps = ${safePropsJson};
  var currentState = null;
  var capabilities = ${safeCapsJson};
  var initListeners = [];
  var themeListeners = [];
  var ackListeners = [];
  var hasInit = false;

  function applyThemeVars(t){
    if(!t || !t.vars) return;
    currentTheme = t;
    var root = document.documentElement;
    root.setAttribute('data-theme-mode', t.mode === 'dark' ? 'dark' : 'light');
    root.style.colorScheme = t.mode === 'dark' ? 'dark' : 'light';
    var map = {
      '--color-frame': t.vars.frame,
      '--color-canvas': t.vars.canvas,
      '--color-surface': t.vars.surface,
      '--color-ink': t.vars.ink,
      '--color-muted': t.vars.muted,
      '--color-accent': t.vars.accent,
      '--color-accent-hover': t.vars.accentHover,
      '--color-accent-soft': t.vars.accentSoft,
      '--font-reading': t.vars.fontReading
    };
    for(var k in map){
      if(map[k]) root.style.setProperty(k, map[k]);
    }
  }

  function post(type, payload){
    try {
      window.parent.postMessage({
        bridge: BRIDGE,
        nonce: NONCE,
        type: type,
        payload: payload
      }, '*');
    } catch (e) {}
  }

  window.addEventListener('message', function(ev){
    var msg = ev.data;
    if(!msg || msg.bridge !== BRIDGE || msg.nonce !== NONCE) return;
    if(msg.type === 'INIT'){
      var p = msg.payload || {};
      if(p.theme) applyThemeVars(p.theme);
      if(p.props !== undefined) currentProps = p.props;
      if(p.state !== undefined) currentState = p.state;
      hasInit = true;
      for(var i=0;i<initListeners.length;i++){
        try { initListeners[i]({ props: currentProps, state: currentState, theme: currentTheme, capabilities: capabilities }); } catch(e){}
      }
      reportHeight();
    } else if(msg.type === 'THEME_CHANGE'){
      if(msg.payload) applyThemeVars(msg.payload);
      for(var j=0;j<themeListeners.length;j++){
        try { themeListeners[j](currentTheme); } catch(e){}
      }
    } else if(msg.type === 'SAVE_STATE_ACK'){
      for(var k=0;k<ackListeners.length;k++){
        try { ackListeners[k](msg.payload); } catch(e){}
      }
    }
  });

  var lastReported = 0;
  function reportHeight(){
    var h = Math.max(
      document.documentElement ? document.documentElement.scrollHeight : 0,
      document.body ? document.body.scrollHeight : 0
    );
    if(h > 0 && Math.abs(h - lastReported) > 2){
      lastReported = h;
      post('RESIZE', { height: Math.max(160, Math.min(680, Math.ceil(h))) });
    }
  }

  var roTimer = null;
  if(typeof ResizeObserver === 'function'){
    try {
      var ro = new ResizeObserver(function(){
        if(roTimer) clearTimeout(roTimer);
        roTimer = setTimeout(reportHeight, 100);
      });
      if(document.documentElement) ro.observe(document.documentElement);
      if(document.body) ro.observe(document.body);
    } catch(e){}
  }

  window.SocraticWidget = {
    version: BRIDGE,
    onInit: function(fn){
      if(typeof fn !== 'function') return;
      initListeners.push(fn);
      if(hasInit){
        try { fn({ props: currentProps, state: currentState, theme: currentTheme, capabilities: capabilities }); } catch(e){}
      }
    },
    onThemeChange: function(fn){
      if(typeof fn === 'function') themeListeners.push(fn);
    },
    onSaveAck: function(fn){
      if(typeof fn === 'function') ackListeners.push(fn);
    },
    getProps: function(){ return currentProps; },
    getState: function(){ return currentState; },
    getTheme: function(){ return currentTheme; },
    getCapabilities: function(){ return capabilities; },
    resize: function(height){
      var n = Number(height);
      if(isFinite(n)) post('RESIZE', { height: Math.max(160, Math.min(680, Math.ceil(n))) });
    },
    insertLatex: function(latex){
      if(typeof latex === 'string') post('INSERT_LATEX', { latex: latex });
    },
    sendPrompt: function(prompt){
      if(typeof prompt === 'string') post('SEND_PROMPT', { prompt: prompt });
    },
    saveState: function(state){
      currentState = state;
      post('SAVE_STATE', { state: state });
    }
  };

  window.__SOCRATIC_EMIT_READY__ = function(){
    if(window.__SOCRATIC_SKIP_AUTO_READY__) return;
    post('READY', { height: ${initialMinH} });
  };
})();`;

  const srcdoc = `<!doctype html>
<html lang="zh-CN" data-theme-mode="${theme.mode}">
<head>
<meta http-equiv="Content-Security-Policy" content="${WIDGET_SANDBOX_CSP}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{
  --color-frame:${theme.vars.frame};
  --color-canvas:${theme.vars.canvas};
  --color-surface:${theme.vars.surface};
  --color-ink:${theme.vars.ink};
  --color-muted:${theme.vars.muted};
  --color-accent:${theme.vars.accent};
  --color-accent-hover:${theme.vars.accentHover};
  --color-accent-soft:${theme.vars.accentSoft};
  --font-reading:${theme.vars.fontReading};
  color-scheme:${theme.mode};
}
*,*::before,*::after{box-sizing:border-box;}
html,body{margin:0;padding:0;background-color:rgb(var(--color-canvas));color:rgb(var(--color-ink));overflow-x:hidden;-webkit-font-smoothing:antialiased;}
</style>
<style>
${safeCss}
</style>
</head>
<body>
${htmlCheck.ok ? source.html : `<div style="padding:14px;font-size:13px;line-height:1.6;">已拦截不安全的 HTML 片段：${warning ?? ''}</div>`}
<script>${bridgeBootstrap}</script>
<script>
try {
${safeJs}
} catch (err) {
  console.error('[SocraticWidget error]', err);
}
if (typeof window.__SOCRATIC_EMIT_READY__ === 'function') {
  window.__SOCRATIC_EMIT_READY__();
}
</script>
</body>
</html>`;

  return { srcdoc, warning };
}
