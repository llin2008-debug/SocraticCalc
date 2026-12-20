import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookMarked,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  Eye,
  EyeOff,
  Globe,
  Loader2,
  MessageSquareHeart,
  PlugZap,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
  X
} from 'lucide-react';
import {
  buildFullBackupPayload,
  exportFullBackupJson,
  parseAndValidateBackupJson,
  restoreFromBackupPayload,
  type BackupSummary,
  type SocraticCalcBackupPayload
} from '../../lib/db/backup';
import {
  DEFAULT_SEARCH_CONFIG,
  QUOTA_TIER_LIMITS
} from '../../lib/search/searchConfigStorage';
import {
  getConfiguredApiBaseUrl,
  setConfiguredApiBaseUrl
} from '../../services/apiEndpoint';
import { testModelConnection, type ConnectionTestResult } from '../../services/llm';
import type {
  QuotaTier,
  SearchAndAgentConfig,
  SearchProvider
} from '../../types/search';
import type { AppSettings, ModelConfig, TutorTonePreset } from '../../types/settings';
import {
  clampCustomNote,
  countChars,
  detectProviderPresetId,
  MAX_CUSTOM_TONE_LENGTH,
  MODEL_PROVIDER_PRESETS,
  TUTOR_TONE_PRESETS,
  type ProviderPresetId
} from './settingsStorage';

export interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  searchConfig?: SearchAndAgentConfig;
  storageRevision?: number;
  onChange: (next: AppSettings) => void;
  onChangeSearchConfig?: (next: SearchAndAgentConfig) => void;
  onClose: () => void;
  onDataRestored?: (restoredSettings: AppSettings) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  searchConfig = DEFAULT_SEARCH_CONFIG,
  storageRevision = 0,
  onChange,
  onChangeSearchConfig,
  onClose,
  onDataRestored
}) => {
  const [showApiKey, setShowApiKey] = useState(false);
  const [showSearchKeys, setShowSearchKeys] = useState(false);
  const [liveCounts, setLiveCounts] = useState<{
    sessionCount: number;
    memoryCount: number;
    flashcardCount: number;
    ragDocCount: number;
  } | null>(null);
  const [selectedPreset, setSelectedPreset] = useState<ProviderPresetId>(() =>
    detectProviderPresetId(settings.modelConfig.baseUrl)
  );
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [customNoteDraft, setCustomNoteDraft] = useState(settings.toneConfig.customNote);
  const [proxyBaseUrlDraft, setProxyBaseUrlDraft] = useState(() =>
    getConfiguredApiBaseUrl()
  );
  const [proxyBaseSavedTip, setProxyBaseSavedTip] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupNotice, setBackupNotice] = useState<{
    tone: 'emerald' | 'rose' | 'amber';
    text: string;
  } | null>(null);
  const [pendingRestore, setPendingRestore] = useState<{
    payload: SocraticCalcBackupPayload;
    summary: BackupSummary;
  } | null>(null);

  const isComposingRef = useRef(false);
  const probeAbortRef = useRef<AbortController | null>(null);
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);

  // 弹窗打开或关闭时的生命周期重置与资源回收
  useEffect(() => {
    if (open) {
      setSelectedPreset(detectProviderPresetId(settings.modelConfig.baseUrl));
      setCustomNoteDraft(settings.toneConfig.customNote);
      setProxyBaseUrlDraft(getConfiguredApiBaseUrl());
      setProxyBaseSavedTip(null);
      return;
    }

    probeAbortRef.current?.abort();
    probeAbortRef.current = null;
    setTesting(false);
    setShowApiKey(false);
    setShowSearchKeys(false);
    setTestResult(null);
    setPendingRestore(null);
    setBackupNotice(null);
    setProxyBaseSavedTip(null);
  }, [open]);

  // 懒加载条件卸载时兜底中止正在进行的连通性探测请求
  useEffect(() => {
    return () => {
      probeAbortRef.current?.abort();
      probeAbortRef.current = null;
    };
  }, []);

  // 打开弹窗或 storageRevision 变更时刷新本地存储概况（含 memoryCount）
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void buildFullBackupPayload()
      .then((payload) => {
        if (cancelled) return;
        const flashcardCount = payload.tables.pluginData.filter(
          (row) =>
            row.pluginId === 'builtin-flashcards' && row.key.startsWith('card:')
        ).length;
        setLiveCounts({
          sessionCount: payload.tables.sessions.length,
          memoryCount: payload.tables.memories.length,
          flashcardCount,
          ragDocCount: payload.tables.ragDocs.length
        });
      })
      .catch(() => {
        // 忽略读取异常
      });
    return () => {
      cancelled = true;
    };
  }, [open, storageRevision]);

  // 当非输入法组合态时，保持草稿与外部设置同步
  useEffect(() => {
    if (!isComposingRef.current) {
      setCustomNoteDraft(settings.toneConfig.customNote);
    }
  }, [settings.toneConfig.customNote]);

  // 支持 ESC 快捷关闭
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const updateModelConfig = (patch: Partial<ModelConfig>, clearProbe = true) => {
    if (clearProbe) {
      setTestResult(null);
    }
    onChange({
      ...settings,
      modelConfig: {
        ...settings.modelConfig,
        ...patch
      }
    });
  };

  const handleSelectProviderPreset = (presetId: ProviderPresetId) => {
    setSelectedPreset(presetId);
    setTestResult(null);

    if (presetId === 'custom') {
      return;
    }

    const preset = MODEL_PROVIDER_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;

    updateModelConfig(
      {
        baseUrl: preset.baseUrl,
        model: preset.defaultModel
      },
      true
    );
  };

  const handleTestConnection = async () => {
    probeAbortRef.current?.abort();
    const controller = new AbortController();
    probeAbortRef.current = controller;

    setTesting(true);
    setTestResult(null);

    try {
      const result = await testModelConnection(settings.modelConfig, {
        signal: controller.signal
      });
      if (!controller.signal.aborted) {
        setTestResult(result);
      }
    } finally {
      if (probeAbortRef.current === controller) {
        probeAbortRef.current = null;
        setTesting(false);
      }
    }
  };

  const handleSelectTone = (preset: TutorTonePreset) => {
    onChange({
      ...settings,
      toneConfig: {
        ...settings.toneConfig,
        preset
      }
    });
  };

  const commitCustomNote = (raw: string) => {
    const clamped = clampCustomNote(raw, MAX_CUSTOM_TONE_LENGTH);
    setCustomNoteDraft(clamped);
    if (clamped !== settings.toneConfig.customNote) {
      onChange({
        ...settings,
        toneConfig: {
          ...settings.toneConfig,
          customNote: clamped
        }
      });
    }
  };

  const handleCustomNoteChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const nextValue = event.target.value;
    if (isComposingRef.current) {
      // 中文输入法组合拼写过程中不截断，避免打断拼音候选
      setCustomNoteDraft(nextValue);
      return;
    }
    commitCustomNote(nextValue);
  };

  const handleCompositionStart = () => {
    isComposingRef.current = true;
  };

  const handleCompositionEnd = (event: React.CompositionEvent<HTMLInputElement>) => {
    isComposingRef.current = false;
    commitCustomNote(event.currentTarget.value);
  };

  const handleCustomNoteBlur = () => {
    isComposingRef.current = false;
    commitCustomNote(customNoteDraft);
  };

  const handleSaveProxyBaseUrl = () => {
    const trimmed = proxyBaseUrlDraft.trim();
    const saved = setConfiguredApiBaseUrl(trimmed);
    setProxyBaseUrlDraft(saved);
    if (trimmed && !saved) {
      setProxyBaseSavedTip('代理地址格式无效，请填写 http:// 或 https:// 开头的完整地址（或留空）。');
      return;
    }
    setProxyBaseSavedTip(
      saved
        ? `已保存自定义代理基址：${saved}`
        : '已恢复默认同源相对路径（/api/chat）。'
    );
  };

  const handleExportBackup = async () => {
    if (backupBusy) return;
    setBackupBusy(true);
    setBackupNotice(null);
    try {
      const result = await exportFullBackupJson();
      setBackupNotice({
        tone: 'emerald',
        text: `已导出全量备份 ${result.fileName}（含 ${result.summary.sessionCount} 个会话、${result.summary.assetCount} 张图片、${result.summary.examSetCount} 套整卷、${result.summary.questionCount} 道切题、${result.summary.ragDocCount} 份真题、${result.summary.mistakeCount} 条错题、${result.summary.memoryCount} 条记忆、${result.summary.pluginCount} 个插件、${result.summary.flashcardCount} 张抽认卡，已强制排除模型与搜索 API Key）。`
      });
    } catch (error) {
      setBackupNotice({
        tone: 'rose',
        text:
          error instanceof Error ? error.message : '全量备份导出失败，请稍后重试。'
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleSelectBackupFile = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setBackupNotice(null);
    setPendingRestore(null);
    try {
      const rawText = await file.text();
      const parsed = parseAndValidateBackupJson(rawText);
      if (!parsed.ok) {
        setBackupNotice({ tone: 'rose', text: parsed.error });
        return;
      }
      setPendingRestore({
        payload: parsed.payload,
        summary: parsed.summary
      });
    } catch {
      setBackupNotice({
        tone: 'rose',
        text: `读取备份文件「${file.name}」失败，请确认文件为 UTF-8 JSON。`
      });
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore || backupBusy) return;
    setBackupBusy(true);
    setBackupNotice(null);
    try {
      const restoredSettings = await restoreFromBackupPayload(
        pendingRestore.payload
      );
      const restoredSummary = pendingRestore.summary;
      setPendingRestore(null);
      onDataRestored?.(restoredSettings);
      setBackupNotice({
        tone: 'emerald',
        text: `已恢复备份数据（${restoredSummary.sessionCount} 个会话、${restoredSummary.assetCount} 张图片、${restoredSummary.examSetCount} 套整卷、${restoredSummary.questionCount} 道切题、${restoredSummary.ragDocCount} 份真题、${restoredSummary.mistakeCount} 条错题、${restoredSummary.memoryCount} 条记忆、${restoredSummary.pluginCount} 个插件、${restoredSummary.flashcardCount} 张抽认卡），本机模型与搜索 API Key 已安全保留。`
      });
    } catch (error) {
      setBackupNotice({
        tone: 'rose',
        text:
          error instanceof Error ? error.message : '恢复备份失败，请稍后重试。'
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const customNoteLength = countChars(customNoteDraft);
  const activePresetMeta = MODEL_PROVIDER_PRESETS.find(
    (item) => item.id === selectedPreset
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[1px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-ink/15 bg-frame text-ink shadow-xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 弹窗顶栏 */}
        <div className="flex shrink-0 items-center justify-between border-b border-ink/10 bg-canvas px-4 py-3">
          <div className="min-w-0">
            <h2
              id="settings-modal-title"
              className="truncate text-base font-semibold text-ink"
            >
              模型与引导设置
            </h2>
            <p className="text-[11px] text-muted">
              所有配置仅保存在本机浏览器 localStorage
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭设置"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-muted transition-colors hover:bg-ink/5 hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 可滚动主体三区块 */}
        <div className="flex-1 space-y-3.5 overflow-y-auto px-3.5 py-3.5 sm:px-4 sm:py-4">
          {/* 区块 1：模型接口配置（通用 OpenAI 兼容） */}
          <section className="rounded-2xl border border-ink/10 bg-canvas p-4 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                  <PlugZap className="h-4 w-4" />
                </span>
                <h3 className="text-sm font-semibold text-ink">
                  模型接口配置（OpenAI 兼容）
                </h3>
              </div>
            </div>

            {/* 快捷预设填入 */}
            <div className="mt-3">
              <p className="mb-1.5 text-xs font-medium text-ink/80">
                一键填入常用接口预设
              </p>
              <div className="grid grid-cols-3 gap-1.5">
                {MODEL_PROVIDER_PRESETS.map((preset) => {
                  const isActive = selectedPreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleSelectProviderPreset(preset.id)}
                      className={`rounded-xl border px-2 py-2 text-center text-xs font-medium transition-colors ${
                        isActive
                          ? 'border-accent bg-accent-soft text-accent'
                          : 'border-ink/15 bg-surface/60 text-muted hover:bg-surface hover:text-ink'
                      }`}
                      title={preset.label}
                    >
                      <span className="block truncate">{preset.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
              {activePresetMeta && (
                <p className="mt-1.5 text-[11px] text-muted">
                  {activePresetMeta.hint}
                </p>
              )}
            </div>

            {/* 表单输入字段 */}
            <div className="mt-3.5 space-y-3">
              <div>
                <label
                  htmlFor="settings-base-url"
                  className="mb-1 block text-xs font-medium text-ink/85"
                >
                  Base URL
                </label>
                <input
                  id="settings-base-url"
                  type="url"
                  value={settings.modelConfig.baseUrl}
                  onChange={(e) => {
                    const nextUrl = e.target.value;
                    setSelectedPreset(detectProviderPresetId(nextUrl));
                    updateModelConfig({ baseUrl: nextUrl });
                  }}
                  placeholder="https://generativelanguage.googleapis.com/v1beta/openai/"
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full rounded-xl border border-ink/15 bg-surface/65 px-3 py-2 text-xs text-ink placeholder:text-muted/70 focus:border-accent focus:bg-canvas focus:outline-none focus:ring-2 focus:ring-accent/15 sm:text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="settings-api-key"
                  className="mb-1 block text-xs font-medium text-ink/85"
                >
                  API Key
                </label>
                <div className="relative">
                  <input
                    id="settings-api-key"
                    type={showApiKey ? 'text' : 'password'}
                    value={settings.modelConfig.apiKey}
                    onChange={(e) => updateModelConfig({ apiKey: e.target.value })}
                    placeholder="填写你的 API Key（仅存本机）"
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full rounded-xl border border-ink/15 bg-surface/65 py-2 pl-3 pr-10 text-xs text-ink placeholder:text-muted/70 focus:border-accent focus:bg-canvas focus:outline-none focus:ring-2 focus:ring-accent/15 sm:text-sm"
                  />
                  <button
                    type="button"
                    aria-label={showApiKey ? '隐藏 API Key' : '显示 API Key'}
                    onClick={() => setShowApiKey((prev) => !prev)}
                    className="absolute inset-y-0 right-1.5 my-auto inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-ink/10 hover:text-ink"
                  >
                    {showApiKey ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                <p className="mt-1 flex items-center gap-1 text-[11px] text-muted">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>密钥仅存当前浏览器本地，通过 /api/chat 透传不落盘。</span>
                </p>
              </div>

              <div>
                <label
                  htmlFor="settings-model-name"
                  className="mb-1 block text-xs font-medium text-ink/85"
                >
                  Model Name
                </label>
                <input
                  id="settings-model-name"
                  type="text"
                  value={settings.modelConfig.model}
                  onChange={(e) => updateModelConfig({ model: e.target.value })}
                  placeholder="例如 gemini-4-hydrogen 或 deepseek-flash"
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full rounded-xl border border-ink/15 bg-surface/65 px-3 py-2 text-xs text-ink placeholder:text-muted/70 focus:border-accent focus:bg-canvas focus:outline-none focus:ring-2 focus:ring-accent/15 sm:text-sm"
                />
                <p className="mt-1 text-[11px] text-muted">
                  模型名随官方迭代更新，若测连报 404 可手动替换为最新模型 ID
                </p>
              </div>

              {/* 隐蔽内置：本地 OpenAI 兼容网关接入说明（默认收起） */}
              <details
                data-local-gateway-guide="true"
                className="rounded-xl border border-ink/10 bg-surface/55 px-3 py-2"
              >
                <summary className="cursor-pointer select-none text-[11px] font-medium text-muted hover:text-ink">
                  进阶：接入本地 OpenAI 兼容网关（Ollama / 本地代理池）
                </summary>
                <div className="mt-2 space-y-1.5 text-[11px] leading-relaxed text-ink/80">
                  <ol className="list-decimal space-y-1 pl-4">
                    <li>启动本地 OpenAI 兼容服务（例如 Ollama 默认端口 11434 或本地代理池如 <code className="rounded bg-canvas px-1 font-mono text-[10px]">dsh-xdpool</code>）。</li>
                    <li>在上方 Base URL 填入 <code className="rounded bg-canvas px-1 font-mono text-[10px]">http://127.0.0.1:&lt;端口&gt;/v1</code>，API Key 填任意占位字符（如 <code className="rounded bg-canvas px-1 font-mono text-[10px]">local</code>），Model Name 填本地模型 ID。</li>
                    <li>点击下方「测试连接」验证连通性后切换为真实模型即可开始使用。</li>
                  </ol>
                  <p className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-2.5 py-1.5 text-[10px] text-amber-900 dark:text-amber-200">
                    说明：<code className="font-mono">127.0.0.1</code> 仅在本地开发运行（<code className="font-mono">npm run dev</code>）或局域网自托管时可达；公网 Vercel 部署代理无法回连你本机的地址。
                  </p>
                </div>
              </details>

              {/* 折叠高级配置：自定义代理基址（不改动冻结设置类型，供 Capacitor 原生打包使用） */}
              <details className="rounded-xl border border-ink/10 bg-surface/70 px-3 py-2">
                <summary className="cursor-pointer select-none text-xs font-medium text-muted">
                  高级：自定义转发代理基址（Web/PWA 留空即可）
                </summary>
                <div className="mt-2 space-y-2">
                  <div className="flex items-center gap-2">
                    <input
                      type="url"
                      value={proxyBaseUrlDraft}
                      onChange={(e) => {
                        setProxyBaseUrlDraft(e.target.value);
                        setProxyBaseSavedTip(null);
                      }}
                      placeholder="留空走同源 /api/chat；APK 可填 https://your-domain.vercel.app"
                      autoComplete="off"
                      spellCheck={false}
                      className="min-w-0 flex-1 rounded-xl border border-ink/15 bg-canvas px-2.5 py-1.5 text-xs text-ink placeholder:text-muted/70 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15"
                    />
                    <button
                      type="button"
                      onClick={handleSaveProxyBaseUrl}
                      className="shrink-0 rounded-xl border border-ink/15 bg-canvas px-2.5 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-surface"
                    >
                      保存
                    </button>
                  </div>
                  {proxyBaseSavedTip && (
                    <p className="text-[11px] text-muted">{proxyBaseSavedTip}</p>
                  )}
                </div>
              </details>
            </div>

            {/* 测试连接操作与结果展示 */}
            <div className="mt-3.5 space-y-2.5">
              <button
                type="button"
                onClick={handleTestConnection}
                disabled={testing}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-3.5 py-2.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-65 sm:text-sm"
              >
                {testing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>正在经 /api/chat 探测模型连通性…</span>
                  </>
                ) : (
                  <span>测试连接</span>
                )}
              </button>

              {testResult && (
                <div
                  role="status"
                  className={`rounded-xl border px-3 py-2.5 text-xs leading-relaxed ${
                    testResult.ok
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-200'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {testResult.ok ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="font-medium break-words">{testResult.message}</p>

                      {testResult.ok && settings.modelConfig.demoMode && (
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-emerald-500/20 pt-2">
                          <span className="text-[11px] text-emerald-700 dark:text-emerald-300">
                            当前仍处于免 Key 演示模式，可直接切换：
                          </span>
                          <button
                            type="button"
                            onClick={() => updateModelConfig({ demoMode: false }, false)}
                            className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm transition-colors hover:bg-emerald-700"
                          >
                            切换为真实模型
                          </button>
                        </div>
                      )}

                      {testResult.ok && !settings.modelConfig.demoMode && (
                        <p className="mt-1 text-[11px] text-emerald-700 dark:text-emerald-300">
                          已启用真实模型接口，可直接开始苏格拉底对话。
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* 区块 2：回答语气与防剧透边界 */}
          <section className="rounded-2xl border border-ink/10 bg-canvas p-4 shadow-sm">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                <MessageSquareHeart className="h-4 w-4" />
              </span>
              <h3 className="text-sm font-semibold text-ink">
                回答语气与防剧透边界
              </h3>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2">
              {TUTOR_TONE_PRESETS.map((tone) => {
                const isActive = settings.toneConfig.preset === tone.id;
                return (
                  <button
                    key={tone.id}
                    type="button"
                    onClick={() => handleSelectTone(tone.id)}
                    className={`rounded-xl border p-2.5 text-left transition-all ${
                      isActive
                        ? 'border-accent bg-accent-soft/70 text-ink ring-1 ring-accent/25'
                        : 'border-ink/15 bg-surface/55 text-ink/85 hover:bg-surface'
                    }`}
                  >
                    <p
                      className={`text-xs font-semibold ${
                        isActive ? 'text-accent' : 'text-ink'
                      }`}
                    >
                      {tone.label}
                    </p>
                    <p className="mt-0.5 text-[11px] leading-snug text-muted">
                      {tone.description}
                    </p>
                  </button>
                );
              })}
            </div>

            {/* 自定义补充（IME 友好 30 字限制） */}
            <div className="mt-3.5">
              <div className="mb-1 flex items-center justify-between gap-2">
                <label
                  htmlFor="settings-custom-tone"
                  className="text-xs font-medium text-ink/85"
                >
                  自定义语气补充（可选）
                </label>
                <span
                  className={`text-[11px] font-medium tabular-nums ${
                    customNoteLength >= MAX_CUSTOM_TONE_LENGTH
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-muted'
                  }`}
                >
                  {customNoteLength}/{MAX_CUSTOM_TONE_LENGTH}
                </span>
              </div>
              <input
                id="settings-custom-tone"
                type="text"
                value={customNoteDraft}
                onChange={handleCustomNoteChange}
                onCompositionStart={handleCompositionStart}
                onCompositionEnd={handleCompositionEnd}
                onBlur={handleCustomNoteBlur}
                placeholder="例如：多用生活类比，公式先说清楚变量含义"
                className="w-full rounded-xl border border-ink/15 bg-surface/65 px-3 py-2 text-xs text-ink placeholder:text-muted/70 focus:border-accent focus:bg-canvas focus:outline-none focus:ring-2 focus:ring-accent/15 sm:text-sm"
              />
            </div>

            <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-800 dark:text-amber-300">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>
                <strong>防剧透铁律优先级高于语气设定</strong>
                ：此处仅调整表达口吻；即使填写“直接给答案”，系统仍只分步引导而不越界剧透。
              </span>
            </div>
          </section>

          {/* 区块 3：运行与检索偏好 */}
          <section className="divide-y divide-ink/10 rounded-2xl border border-ink/10 bg-canvas px-4 py-1 shadow-sm">
            <div className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <p className="text-xs font-semibold text-ink">
                    免 Key 演示模式
                  </p>
                </div>
                <p className="mt-0.5 text-[11px] text-muted">
                  与顶栏开关实时同步，开启后无需填 Key 即可演练全部流程
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.modelConfig.demoMode}
                aria-label="切换免 Key 演示模式"
                onClick={() =>
                  updateModelConfig(
                    { demoMode: !settings.modelConfig.demoMode },
                    false
                  )
                }
                className={`inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                  settings.modelConfig.demoMode
                    ? 'justify-end bg-emerald-500'
                    : 'justify-start bg-ink/25'
                }`}
              >
                <span className="h-5 w-5 rounded-full bg-white shadow-sm" />
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <BookMarked className="h-3.5 w-3.5 shrink-0 text-accent" />
                  <p className="text-xs font-semibold text-ink">
                    对话时关联本地真题库（RAG）
                  </p>
                </div>
                <p className="mt-0.5 text-[11px] text-muted">
                  自动检索高数/线代高频真题思路作为溯源提示（不剧透解答）
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.enableRag}
                aria-label="切换对话时关联本地真题库"
                onClick={() =>
                  onChange({
                    ...settings,
                    enableRag: !settings.enableRag
                  })
                }
                className={`inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                  settings.enableRag
                    ? 'justify-end bg-accent'
                    : 'justify-start bg-ink/25'
                }`}
              >
                <span className="h-5 w-5 rounded-full bg-white shadow-sm" />
              </button>
            </div>
          </section>

          {/* 区块 3.5：Agent 工具配额（固定两档）与联网搜索（独立键排除备份） */}
          <section className="rounded-2xl border border-ink/10 bg-canvas p-4 shadow-sm space-y-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                  <Cpu className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-ink">
                    Agent 工具配额与联网搜索
                  </h3>
                  <p className="text-[11px] text-muted">
                    独立存储于本机，强制排除在全量 JSON 备份之外
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={searchConfig.agentToolsEnabled}
                aria-label="切换 Agent 受控工具总开关"
                onClick={() =>
                  onChangeSearchConfig?.({
                    ...searchConfig,
                    agentToolsEnabled: !searchConfig.agentToolsEnabled
                  })
                }
                className={`inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                  searchConfig.agentToolsEnabled
                    ? 'justify-end bg-accent'
                    : 'justify-start bg-ink/25'
                }`}
              >
                <span className="h-5 w-5 rounded-full bg-white shadow-sm" />
              </button>
            </div>

            {/* 固定三档配额分段切换（禁止手动输入自定义上限） */}
            <div>
              <p className="mb-1.5 text-xs font-medium text-ink/85">
                上下文与工具配额档位（固定三档，安全红线恒不可关闭）
              </p>
              <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                {(['lite', 'standard', 'heavy'] as QuotaTier[]).map((tierKey) => {
                  const meta = QUOTA_TIER_LIMITS[tierKey];
                  const isSelected = searchConfig.quotaTier === tierKey;
                  return (
                    <button
                      key={tierKey}
                      type="button"
                      data-quota-tier={tierKey}
                      aria-pressed={isSelected}
                      onClick={() =>
                        onChangeSearchConfig?.({
                          ...searchConfig,
                          quotaTier: tierKey
                        })
                      }
                      className={`rounded-xl border p-2 text-left transition-all sm:p-2.5 ${
                        isSelected
                          ? 'border-accent bg-accent-soft/75 ring-1 ring-accent/25'
                          : 'border-ink/15 bg-surface/55 hover:bg-surface'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span
                          className={`text-xs font-semibold ${
                            isSelected ? 'text-accent' : 'text-ink'
                          }`}
                        >
                          {meta.label}
                        </span>
                        <span className="font-mono text-[10px] text-muted">
                          ≤{meta.maxAgentSteps}步
                        </span>
                      </div>
                      <p className="mt-0.5 text-[10px] leading-snug text-muted">
                        {meta.targetModelHint}
                      </p>
                    </button>
                  );
                })}
              </div>
              {(() => {
                const activeMeta =
                  QUOTA_TIER_LIMITS[searchConfig.quotaTier] ??
                  QUOTA_TIER_LIMITS.standard;
                return (
                  <p className="mt-2 rounded-xl border border-ink/10 bg-surface/55 px-2.5 py-1.5 font-mono text-[10px] leading-relaxed text-ink/80">
                    当前（{activeMeta.label}）：≤ {activeMeta.maxAgentSteps} 步 · 工具{' '}
                    {Math.round(activeMeta.maxToolOutputChars / 1000)}K · 约{' '}
                    {Math.round(activeMeta.compactTriggerTokens / 1000)}K 估算 Token
                    触发压缩（含系统提示与工具预留） / 留{' '}
                    {activeMeta.compactKeepRecentMsgs} 条 · 记忆{' '}
                    {activeMeta.maxMemoryInjectCount}（保底 {activeMeta.minPreferenceMemoryCount}） · 插件{' '}
                    {Math.round(activeMeta.maxPluginJsonBytes / 1024)} KB · 组件{' '}
                    {Math.round(activeMeta.maxWidgetJsonBytes / 1024)} KB（AI / Canvas ≤{' '}
                    {Math.round(activeMeta.maxAiWidgetJsonBytes / 1024)} KB）
                  </p>
                );
              })()}
            </div>

            {/* 联网搜索源与 BYOK 密钥 */}
            <div className="space-y-2.5 border-t border-ink/10 pt-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Globe className="h-3.5 w-3.5 text-accent" />
                  <span className="text-xs font-semibold text-ink">
                    联网搜索通道（BYOK 优先，无 Key 开放源 4s 兜底）
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSearchKeys((prev) => !prev)}
                  className="text-[11px] font-medium text-accent hover:underline"
                >
                  {showSearchKeys ? '隐藏密钥' : '显示密钥'}
                </button>
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {(
                  [
                    { id: 'auto', label: '自动优先' },
                    { id: 'bocha', label: '博查' },
                    { id: 'tavily', label: 'Tavily' },
                    { id: 'open', label: '仅开放源' }
                  ] as ReadonlyArray<{ id: SearchProvider; label: string }>
                ).map((opt) => {
                  const active = searchConfig.provider === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        onChangeSearchConfig?.({
                          ...searchConfig,
                          provider: opt.id
                        })
                      }
                      className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                        active
                          ? 'border-accent bg-accent-soft text-accent'
                          : 'border-ink/15 bg-surface/60 text-muted hover:text-ink'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="settings-bocha-key"
                    className="mb-1 block text-[11px] font-medium text-muted"
                  >
                    博查 Search API Key（选填）
                  </label>
                  <input
                    id="settings-bocha-key"
                    type={showSearchKeys ? 'text' : 'password'}
                    value={searchConfig.bochaApiKey}
                    onChange={(e) =>
                      onChangeSearchConfig?.({
                        ...searchConfig,
                        bochaApiKey: e.target.value
                      })
                    }
                    placeholder="仅存本机，不写入备份"
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full rounded-xl border border-ink/15 bg-surface/65 px-2.5 py-1.5 text-xs text-ink placeholder:text-muted/70 focus:border-accent focus:bg-canvas focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="settings-tavily-key"
                    className="mb-1 block text-[11px] font-medium text-muted"
                  >
                    Tavily API Key（选填）
                  </label>
                  <input
                    id="settings-tavily-key"
                    type={showSearchKeys ? 'text' : 'password'}
                    value={searchConfig.tavilyApiKey}
                    onChange={(e) =>
                      onChangeSearchConfig?.({
                        ...searchConfig,
                        tavilyApiKey: e.target.value
                      })
                    }
                    placeholder="tvly-...（仅存本机）"
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full rounded-xl border border-ink/15 bg-surface/65 px-2.5 py-1.5 text-xs text-ink placeholder:text-muted/70 focus:border-accent focus:bg-canvas focus:outline-none"
                  />
                </div>
              </div>
              <p
                data-cn-search-hint="true"
                className="text-[10px] leading-relaxed text-muted"
              >
                中国大陆网络推荐配置博查（Bocha）API Key；未配置时自动优先命中本地高频定理库 + 大陆直连学术源（OpenAlex / arXiv），最长 4 秒兜底降级为仅本地模式，绝不报错中断。
              </p>
            </div>
          </section>

          {/* 区块 4：本地 IndexedDB 全量备份与恢复（强制排除 apiKey） */}
          <section className="rounded-2xl border border-ink/10 bg-canvas p-4 shadow-sm">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                <Database className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-ink">
                  本地数据与全量备份（IndexedDB）
                </h3>
                <p className="text-[11px] text-muted">
                  包含对话记录、图片、真题库、错题本与长期记忆；导出强制排除所有 API Key
                </p>
                {liveCounts && (
                  <p
                    data-backup-live-counts="true"
                    className="mt-1 font-mono text-[10px] text-ink/75"
                  >
                    当前本机：{liveCounts.sessionCount} 会话 · {liveCounts.ragDocCount} 份真题 · {liveCounts.memoryCount} 条记忆 · {liveCounts.flashcardCount} 张抽认卡
                  </p>
                )}
              </div>
            </div>

            <input
              ref={backupFileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleSelectBackupFile(e)}
              className="hidden"
            />

            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={backupBusy}
                onClick={() => void handleExportBackup()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-accent px-3 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
              >
                {backupBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                <span>导出全量备份 (.json)</span>
              </button>

              <button
                type="button"
                disabled={backupBusy}
                onClick={() => backupFileInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-ink/15 bg-surface/70 px-3 py-2 text-xs font-semibold text-ink transition-colors hover:bg-surface disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>导入备份恢复</span>
              </button>
            </div>

            {pendingRestore && (
              <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">
                <p className="font-semibold">确认覆盖恢复以下备份数据？</p>
                <p className="mt-1 text-[11px] leading-relaxed text-amber-800 dark:text-amber-300">
                  备份时间：{pendingRestore.summary.exportedAt.slice(0, 19).replace('T', ' ')} · 版本 v{pendingRestore.summary.schemaVersion}
                  <br />
                  包含：{pendingRestore.summary.sessionCount} 个会话、{pendingRestore.summary.assetCount} 张图片、{pendingRestore.summary.examSetCount} 套整卷、{pendingRestore.summary.questionCount} 道切题、{pendingRestore.summary.ragDocCount} 份真题、{pendingRestore.summary.mistakeCount} 条错题、{pendingRestore.summary.memoryCount} 条记忆、{pendingRestore.summary.pluginCount} 个插件、{pendingRestore.summary.flashcardCount} 张抽认卡（将保留本机模型与搜索 API Key）。
                </p>
                <div className="mt-2.5 flex items-center gap-2">
                  <button
                    type="button"
                    disabled={backupBusy}
                    onClick={() => void handleConfirmRestore()}
                    className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-amber-700 disabled:opacity-60"
                  >
                    确认覆盖恢复
                  </button>
                  <button
                    type="button"
                    disabled={backupBusy}
                    onClick={() => setPendingRestore(null)}
                    className="rounded-lg border border-amber-500/30 bg-canvas px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-500/15 dark:text-amber-300"
                  >
                    取消
                  </button>
                </div>
              </div>
            )}

            {backupNotice && (
              <div
                role="status"
                className={`mt-3 rounded-xl border px-3 py-2 text-xs leading-relaxed ${
                  backupNotice.tone === 'emerald'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                    : backupNotice.tone === 'rose'
                      ? 'border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-200'
                      : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                }`}
              >
                {backupNotice.text}
              </div>
            )}
          </section>
        </div>

        {/* 弹窗底栏 */}
        <div className="safe-bottom flex shrink-0 items-center justify-between gap-3 border-t border-ink/10 bg-canvas px-4 pt-3">
          <span className="text-[11px] text-muted">
            修改已自动保存至本机浏览器
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover sm:text-sm"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
};
