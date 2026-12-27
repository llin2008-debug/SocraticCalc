/**
 * 设置页「跨端同步（端到端加密）」配置区块
 * - 纯恢复口令 + #sync= 配对链接 MVP（绝不手写 QR 码引擎，零新增 npm 依赖）
 * - 服务端零明文、严格排除所有 API Key
 */

import React, { useEffect, useState } from 'react';
import {
  Check,
  Cloud,
  CloudOff,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldCheck,
  X
} from 'lucide-react';
import {
  buildSyncPairingFragment,
  generateSyncSecret,
  parseSyncPairingFragment
} from '../../lib/sync/crypto';
import {
  syncEngine,
  type SyncRuntimeSnapshot
} from '../../lib/sync/syncEngine';
import { loadLocalSyncSecret } from '../../lib/sync/syncRepo';
import type { SyncAssetsMode } from '../../types/sync';

function formatSyncTime(iso?: string): string {
  if (!iso) return '尚未同步';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 19).replace('T', ' ');
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())} ${pad(
    dt.getHours()
  )}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())}`;
}

const ASSET_MODE_OPTIONS: ReadonlyArray<{
  value: SyncAssetsMode;
  label: string;
  desc: string;
}> = [
  { value: 'on_demand', label: '按需懒加载', desc: '推荐 · 仅同步压缩题图' },
  { value: 'wifi_only', label: '仅 Wi-Fi', desc: '省移动流量' },
  { value: 'off', label: '关闭图片', desc: '仅同步纯文本记录' }
];

export const CloudSyncSection: React.FC = () => {
  const [snap, setSnap] = useState<SyncRuntimeSnapshot>(() =>
    syncEngine.getSnapshot()
  );
  const [secretInput, setSecretInput] = useState('');
  const [endpointDraft, setEndpointDraft] = useState(
    () => syncEngine.getSnapshot().endpointBase ?? ''
  );
  const [showAdvancedEndpoint, setShowAdvancedEndpoint] = useState(false);
  const [showStoredSecret, setShowStoredSecret] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copiedKind, setCopiedKind] = useState<'link' | 'secret' | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const [qrBusy, setQrBusy] = useState(false);
  const [qrMatrix, setQrMatrix] = useState<{
    size: number;
    pathD: string;
  } | null>(null);
  const [notice, setNotice] = useState<{
    tone: 'emerald' | 'rose' | 'amber';
    text: string;
  } | null>(null);

  useEffect(() => {
    const unsub = syncEngine.subscribe((next) => {
      setSnap(next);
    });
    void syncEngine.hydrate();
    return unsub;
  }, []);

  const storedSecret = snap.enabled ? loadLocalSyncSecret() : '';

  const copyText = async (text: string, kind: 'link' | 'secret') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKind(kind);
      setTimeout(() => setCopiedKind(null), 2000);
    } catch {
      setNotice({
        tone: 'amber',
        text: '当前浏览器禁止自动剪贴板写入，请手动选中复制。'
      });
    }
  };

  const handleGenerateSecret = () => {
    const fresh = generateSyncSecret();
    setSecretInput(fresh);
    setNotice({
      tone: 'amber',
      text: '已生成高熵恢复口令，请务必在启用后备份或复制到另一台设备。'
    });
  };

  const handleEnableSync = async () => {
    const raw = secretInput.trim();
    if (!raw) {
      setNotice({
        tone: 'rose',
        text: '请先点击「生成新口令」，或粘贴另一台设备的恢复口令 / #sync= 配对链接。'
      });
      return;
    }

    setBusy(true);
    setNotice(null);
    try {
      // 允许用户直接粘贴完整的 #sync=... 配对链接或纯恢复口令
      const parsedLink = parseSyncPairingFragment(raw);
      const effectiveSecret = parsedLink?.secret ?? raw;
      const effectiveEndpoint =
        parsedLink?.endpointBase ?? (endpointDraft.trim() || undefined);

      const res = await syncEngine.enableWithSecret(effectiveSecret, {
        endpointBase: effectiveEndpoint
      });
      setSecretInput('');
      if (res.lastError) {
        setNotice({
          tone: 'amber',
          text: `同步已启用（Vault ${res.vaultIdShort}），但首次连网返回提示：${res.lastError}`
        });
      } else {
        setNotice({
          tone: 'emerald',
          text: `跨端端到端加密同步已开启（Vault ${res.vaultIdShort}），首次同步完成。`
        });
      }
    } catch (error) {
      setNotice({
        tone: 'rose',
        text: error instanceof Error ? error.message : '启用同步失败。'
      });
    } finally {
      setBusy(false);
    }
  };

  const buildPairingUrl = (): string => {
    if (!storedSecret) return '';
    const fragment = buildSyncPairingFragment({
      secret: storedSecret,
      endpointBase: snap.endpointBase
    });
    const baseOrigin =
      typeof window !== 'undefined'
        ? `${window.location.origin}${window.location.pathname}`
        : 'https://socraticcalc.xyz/';
    return `${baseOrigin}${fragment}`;
  };

  const handleCopyPairingLink = () => {
    const url = buildPairingUrl();
    if (!url) return;
    void copyText(url, 'link');
  };

  /** 按需动态 import('uqr') 生成纯矢量 SVG 路径（首屏 0 字节增量；border=4 保证标准静区） */
  const handleTogglePairingQr = async () => {
    if (qrOpen) {
      setQrOpen(false);
      return;
    }
    const url = buildPairingUrl();
    if (!url) return;
    setQrOpen(true);
    setQrBusy(true);
    try {
      const { encode } = await import('uqr');
      const result = encode(url, { ecc: 'M', border: 4 });
      const parts: string[] = [];
      for (let y = 0; y < result.size; y += 1) {
        const row = result.data[y];
        for (let x = 0; x < result.size; x += 1) {
          if (row[x]) {
            parts.push(`M${x},${y}h1v1h-1z`);
          }
        }
      }
      setQrMatrix({ size: result.size, pathD: parts.join('') });
    } catch {
      setNotice({
        tone: 'rose',
        text: '二维码生成失败，请改用「复制 #sync= 配对链接」。'
      });
      setQrOpen(false);
    } finally {
      setQrBusy(false);
    }
  };

  const handleSyncNow = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await syncEngine.syncNow('manual');
      if (res.lastError) {
        setNotice({ tone: 'rose', text: res.lastError });
      } else {
        setNotice({
          tone: 'emerald',
          text: `同步完成（最新序号 #${res.lastPulledSeq}）。`
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async (clearSecret: boolean) => {
    setBusy(true);
    try {
      await syncEngine.disableSync({ clearSecret });
      setShowStoredSecret(false);
      setQrOpen(false);
      setQrMatrix(null);
      setNotice({
        tone: 'amber',
        text: clearSecret
          ? '已停用同步并清除本机恢复口令（本机学习数据均已保留）。'
          : '已暂停云端同步（保留口令配置，随时可重新开启）。'
      });
    } finally {
      setBusy(false);
    }
  };

  const statusMeta =
    !snap.enabled
      ? {
          dot: 'bg-ink/25',
          label: '未启用',
          badgeClass: 'bg-surface text-muted'
        }
      : snap.status === 'syncing'
        ? {
            dot: 'bg-accent animate-pulse',
            label: '同步中…',
            badgeClass: 'bg-accent-soft text-accent'
          }
        : snap.status === 'error'
          ? {
              dot: 'bg-rose-500',
              label: '同步异常',
              badgeClass: 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
            }
          : snap.status === 'offline_queued'
            ? {
                dot: 'bg-amber-500',
                label: `离线待同步 (${snap.pendingCount})`,
                badgeClass: 'bg-amber-500/12 text-amber-800 dark:text-amber-300'
              }
            : {
                dot: 'bg-emerald-500',
                label: '已同步',
                badgeClass:
                  'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
              };

  return (
    <section
      data-settings-sync-section="true"
      className="rounded-2xl border border-ink/10 bg-canvas p-4 shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
            {snap.enabled ? (
              <Cloud className="h-4 w-4" />
            ) : (
              <CloudOff className="h-4 w-4" />
            )}
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-ink">
              跨端同步（端到端加密）
            </h3>
            <p className="text-[11px] text-muted">
              手机 PWA ⇄ PC 增量密文同步 · 服务端零明文 · 严格排除所有 API Key
            </p>
          </div>
        </div>

        <span
          data-sync-status-badge="true"
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${statusMeta.badgeClass}`}
        >
          <span
            aria-hidden="true"
            className={`h-1.5 w-1.5 rounded-full ${statusMeta.dot}`}
          />
          <span>{statusMeta.label}</span>
        </span>
      </div>

      {!snap.enabled ? (
        <div className="mt-3 space-y-2.5">
          <div>
            <label
              htmlFor="settings-sync-secret-input"
              className="mb-1 block text-[11px] font-medium text-muted"
            >
              同步恢复口令或另一台设备的 #sync= 配对链接
            </label>
            <div className="flex gap-2">
              <input
                id="settings-sync-secret-input"
                type="text"
                value={secretInput}
                onChange={(e) => setSecretInput(e.target.value)}
                placeholder="粘贴 XXXX-XXXX-... 口令或完整配对链接"
                autoComplete="off"
                spellCheck={false}
                className="min-w-0 flex-1 rounded-xl border border-ink/15 bg-surface/65 px-2.5 py-1.5 font-mono text-xs text-ink placeholder:font-sans placeholder:text-muted/70 focus:border-accent focus:bg-canvas focus:outline-none"
              />
              <button
                type="button"
                onClick={handleGenerateSecret}
                className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-ink/15 bg-surface/80 px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface"
              >
                <KeyRound className="h-3.5 w-3.5 text-accent" />
                <span>生成新口令</span>
              </button>
            </div>
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowAdvancedEndpoint((v) => !v)}
              className="text-[11px] font-medium text-muted underline-offset-2 hover:text-ink hover:underline"
            >
              {showAdvancedEndpoint
                ? '收起自定义同步服务地址'
                : '高级：自定义同步服务基址（默认同源 /api/sync）'}
            </button>
            {showAdvancedEndpoint && (
              <input
                type="url"
                value={endpointDraft}
                onChange={(e) => setEndpointDraft(e.target.value)}
                placeholder="例如 https://v3-personal.socraticcalc.pages.dev"
                autoComplete="off"
                spellCheck={false}
                className="mt-1.5 w-full rounded-xl border border-ink/15 bg-surface/65 px-2.5 py-1.5 font-mono text-xs text-ink placeholder:font-sans placeholder:text-muted/70 focus:border-accent focus:bg-canvas focus:outline-none"
              />
            )}
          </div>

          <button
            type="button"
            disabled={busy || !secretInput.trim()}
            onClick={() => void handleEnableSync()}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-accent px-3 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-55"
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5" />
            )}
            <span>启用端到端加密同步</span>
          </button>
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <div className="rounded-xl border border-ink/10 bg-surface/55 px-3 py-2 text-[11px] leading-relaxed text-muted">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span>
                空间 ID：
                <code className="font-mono text-ink">
                  {snap.vaultIdShort}…
                </code>
              </span>
              <span className="tabular-nums">
                最近同步：{formatSyncTime(snap.lastSyncedAt)}
              </span>
            </div>
            {snap.skippedLargeAssetCount > 0 && (
              <p className="mt-1 text-amber-800 dark:text-amber-300">
                有 {snap.skippedLargeAssetCount} 个超限大文件（如整本 PDF &gt; 1.4 MB）仅保留在本机，不占用云端同步配额。
              </p>
            )}
            {snap.lastError && (
              <p className="mt-1 text-rose-700 dark:text-rose-300">
                最近错误：{snap.lastError}
              </p>
            )}
          </div>

          {/* 一键配对、扫码配对与立即同步 */}
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              disabled={busy || !storedSecret}
              onClick={handleCopyPairingLink}
              className="inline-flex items-center justify-center gap-1 rounded-xl bg-accent px-2.5 py-2 text-[11px] font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover disabled:opacity-55"
            >
              {copiedKind === 'link' ? (
                <Check className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <Link2 className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="truncate">
                {copiedKind === 'link' ? '已复制链接' : '复制配对链'}
              </span>
            </button>

            <button
              type="button"
              data-sync-qr-toggle-btn="true"
              disabled={busy || !storedSecret}
              onClick={() => void handleTogglePairingQr()}
              className={`inline-flex items-center justify-center gap-1 rounded-xl border px-2.5 py-2 text-[11px] font-semibold transition-colors disabled:opacity-55 ${
                qrOpen
                  ? 'border-accent bg-accent-soft text-accent'
                  : 'border-ink/15 bg-surface/75 text-ink hover:bg-surface'
              }`}
            >
              <QrCode className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{qrOpen ? '收起二维码' : '扫码配对'}</span>
            </button>

            <button
              type="button"
              disabled={busy || snap.status === 'syncing'}
              onClick={() => void handleSyncNow()}
              className="inline-flex items-center justify-center gap-1 rounded-xl border border-ink/15 bg-surface/75 px-2.5 py-2 text-[11px] font-semibold text-ink transition-colors hover:bg-surface disabled:opacity-55"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 shrink-0 ${
                  snap.status === 'syncing' ? 'animate-spin text-accent' : ''
                }`}
              />
              <span className="truncate">立即同步</span>
            </button>
          </div>

          {/* 按需懒加载扫码配对区：无论深浅主题强制纯白底 + 纯黑码 + 4 格静区与外留白，确保深色模式手机一秒扫出 */}
          {qrOpen && (
            <div
              data-sync-qr-panel="true"
              className="rounded-2xl border border-ink/12 bg-surface/55 p-3"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink">
                  手机直接扫码配对（无需经微信转发口令）
                </span>
                <button
                  type="button"
                  aria-label="关闭配对二维码"
                  onClick={() => setQrOpen(false)}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-lg text-muted hover:bg-canvas hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="flex flex-col items-center gap-2">
                <div
                  data-sync-qr-white-box="true"
                  style={{
                    backgroundColor: '#ffffff',
                    color: '#000000',
                    padding: '14px'
                  }}
                  className="inline-flex items-center justify-center rounded-xl border border-ink/15 shadow-sm"
                >
                  {qrBusy || !qrMatrix ? (
                    <div className="flex h-44 w-44 items-center justify-center">
                      <Loader2 className="h-5 w-5 animate-spin text-accent" />
                    </div>
                  ) : (
                    <svg
                      role="img"
                      aria-label="跨端端到端同步配对二维码"
                      viewBox={`0 0 ${qrMatrix.size} ${qrMatrix.size}`}
                      width={196}
                      height={196}
                      shapeRendering="crispEdges"
                      style={{ display: 'block', backgroundColor: '#ffffff' }}
                    >
                      <rect
                        width={qrMatrix.size}
                        height={qrMatrix.size}
                        fill="#ffffff"
                      />
                      <path d={qrMatrix.pathD} fill="#000000" />
                    </svg>
                  )}
                </div>
                <p className="text-center text-[10px] leading-relaxed text-muted">
                  二维码包含本机端到端恢复口令，请勿截图外传；手机扫码确认后会自动清除地址栏中的{' '}
                  <code className="font-mono">#sync=</code>。
                </p>
              </div>
            </div>
          )}

          {/* 恢复口令查看与复制 */}
          <div className="flex items-center justify-between gap-2 rounded-xl border border-ink/10 bg-surface/45 px-2.5 py-1.5 text-xs">
            <span className="truncate font-mono text-[11px] text-ink/85">
              {showStoredSecret
                ? storedSecret
                : '••••-••••-••••-••••-••••-••••'}
            </span>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                aria-label={showStoredSecret ? '隐藏恢复口令' : '显示恢复口令'}
                onClick={() => setShowStoredSecret((v) => !v)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-canvas hover:text-ink"
              >
                {showStoredSecret ? (
                  <EyeOff className="h-3.5 w-3.5" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                aria-label="复制恢复口令"
                onClick={() => void copyText(storedSecret, 'secret')}
                className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-muted hover:bg-canvas hover:text-ink"
              >
                {copiedKind === 'secret' ? (
                  <Check className="h-3 w-3 text-emerald-600" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                <span>{copiedKind === 'secret' ? '已复制' : '复制口令'}</span>
              </button>
            </div>
          </div>

          {/* 图片/附件同步策略 */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-medium text-muted">
              题目图片同步策略（超 1.4 MB 整本 PDF 始终仅本机保留）
            </p>
            <div className="grid grid-cols-3 gap-1.5">
              {ASSET_MODE_OPTIONS.map((opt) => {
                const active = snap.syncAssetsMode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() =>
                      void syncEngine.updatePreferences({
                        syncAssetsMode: opt.value
                      })
                    }
                    className={`rounded-xl border px-2 py-1.5 text-left transition-colors ${
                      active
                        ? 'border-accent bg-accent-soft/80 text-accent'
                        : 'border-ink/10 bg-surface/50 text-ink hover:bg-surface'
                    }`}
                  >
                    <div className="text-[11px] font-semibold">{opt.label}</div>
                    <div className="mt-0.5 text-[10px] opacity-80">{opt.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
            <span className="text-muted">
              链接中的 <code className="font-mono">#sync=</code> 片段仅在本地解析，绝不发往服务器。
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDisable(false)}
                className="font-medium text-muted hover:text-ink"
              >
                暂停同步
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDisable(true)}
                className="font-medium text-rose-600 hover:text-rose-700 dark:text-rose-400"
              >
                清除口令并退出
              </button>
            </div>
          </div>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className={`mt-3 rounded-xl border px-3 py-2 text-xs leading-relaxed ${
            notice.tone === 'emerald'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
              : notice.tone === 'rose'
                ? 'border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-200'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200'
          }`}
        >
          {notice.text}
        </div>
      )}
    </section>
  );
};
