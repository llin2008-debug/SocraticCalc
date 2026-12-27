/**
 * 客户端端到端加密（E2EE）静默同步控制器（v3-personal）
 * - visibilitychange 切回前台静默 pull、本地写入 2.5s 防抖 push、离线保留脏队列恢复 online 自动补推
 * - 统一经 src/services/apiEndpoint.ts 解析同步接口基址（兼容 Web、Preview、Capacitor）
 * - 图片/切图按需懒同步，自动跳过 > 1.4 MB 原始超限文件（如整本 PDF）仅本机保留
 */

import { getApiEndpoint } from '../../services/apiEndpoint';
import type {
  DerivedSyncCredentials,
  EncryptedSyncEnvelope,
  SyncAssetsMode,
  SyncConfig,
  SyncDirtyEntry,
  SyncPullResponse,
  SyncPushItem,
  SyncPushResponse,
  SyncStatusKind
} from '../../types/sync';
import { db } from '../db/database';
import { ensureDexieReady } from '../db/migration';
import {
  decryptSyncBytes,
  decryptSyncPayload,
  deriveSyncCredentials,
  encryptSyncBytes,
  encryptSyncPayload,
  normalizeSyncSecret,
  parseSyncPairingFragment,
  type SyncPairingPayload
} from './crypto';
import { MAX_SYNC_PUSH_BATCH } from './serverShared';
import {
  applyRemoteSyncRecord,
  collectLocalSyncRecords,
  diffSnapshotsToDirtyEntries,
  loadKnownRecordsMap,
  loadLocalSyncSecret,
  loadSyncConfig,
  loadSyncDirtyQueue,
  loadSyncTombstones,
  loadUploadedAssetIds,
  saveKnownRecordsMap,
  saveLocalSyncSecret,
  saveSyncConfig,
  saveSyncDirtyQueue,
  saveSyncTombstones,
  saveUploadedAssetIds,
  syncCompositeKey,
  type LocalSyncRecordSnapshot
} from './syncRepo';

/** 原始字节上传阈值 1.4 MB（经 Base64URL 编码 + GCM 标签后约 1.87 MB，严格低于服务端 2 MB 限制） */
export const MAX_SYNC_RAW_ASSET_BYTES = Math.floor(1.4 * 1024 * 1024);
const PUSH_DEBOUNCE_MS = 2500;

export interface SyncRuntimeSnapshot {
  status: SyncStatusKind;
  enabled: boolean;
  vaultId: string;
  vaultIdShort: string;
  deviceId: string;
  endpointBase?: string;
  syncAssetsMode: SyncAssetsMode;
  lastSyncedAt?: string;
  lastPulledSeq: number;
  pendingCount: number;
  skippedLargeAssetCount: number;
  lastError: string | null;
  isOnline: boolean;
}

export type SyncListener = (snapshot: SyncRuntimeSnapshot) => void;

export function resolveSyncEndpointUrl(
  subPath: '/push' | '/pull' | '/blob',
  customEndpointBase?: string
): string {
  const cleanSub = subPath.startsWith('/') ? subPath : `/${subPath}`;
  if (customEndpointBase && customEndpointBase.trim()) {
    const trimmed = customEndpointBase.trim().replace(/\/+$/, '');
    if (trimmed.endsWith('/api/sync')) {
      return `${trimmed}${cleanSub}`;
    }
    return `${trimmed}/api/sync${cleanSub}`;
  }
  return getApiEndpoint(`/api/sync${cleanSub}`);
}

/**
 * 读取并从 URL hash 中识别 #sync=... 配对链接（不自动清除，等用户确认或取消后调用 clearPairingHashFromUrl）
 */
export function detectPairingFromLocationHash(
  hashText = typeof window !== 'undefined' ? window.location.hash : ''
): SyncPairingPayload | null {
  if (!hashText) return null;
  return parseSyncPairingFragment(hashText);
}

/**
 * 配对完成或取消后立刻清除地址栏与历史记录中的 #sync=... 片段，防止恢复口令滞留
 */
export function clearPairingHashFromUrl(
  win: Pick<Window, 'location' | 'history'> | undefined = typeof window !==
  'undefined'
    ? window
    : undefined
): boolean {
  if (!win || !win.location?.hash || !win.location.hash.includes('sync=')) {
    return false;
  }
  const cleanUrl = `${win.location.pathname || '/'}${win.location.search || ''}`;
  win.history?.replaceState?.(null, '', cleanUrl);
  return true;
}

function isLikelyWifiOrDesktop(): boolean {
  if (typeof navigator === 'undefined') return true;
  const conn = (
    navigator as Navigator & {
      connection?: { type?: string; effectiveType?: string; saveData?: boolean };
    }
  ).connection;
  if (!conn) return true;
  if (conn.saveData) return false;
  if (conn.type === 'cellular') return false;
  return true;
}

function isNetworkOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

class SyncEngineController {
  private listeners = new Set<SyncListener>();
  private dataAppliedListeners = new Set<() => void>();
  private cachedCreds: { secret: string; creds: DerivedSyncCredentials } | null =
    null;
  private inFlight: Promise<SyncRuntimeSnapshot> | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private lifecycleAttached = false;
  private uploadedAssetsInSession = new Set<string>();

  private state: SyncRuntimeSnapshot = {
    status: 'disabled',
    enabled: false,
    vaultId: '',
    vaultIdShort: '',
    deviceId: '',
    syncAssetsMode: 'on_demand',
    lastPulledSeq: 0,
    pendingCount: 0,
    skippedLargeAssetCount: 0,
    lastError: null,
    isOnline: isNetworkOnline()
  };

  getSnapshot(): SyncRuntimeSnapshot {
    return { ...this.state };
  }

  subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  onRemoteDataApplied(listener: () => void): () => void {
    this.dataAppliedListeners.add(listener);
    return () => {
      this.dataAppliedListeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      try {
        listener(snap);
      } catch {
        // 忽略单个订阅者异常
      }
    }
  }

  private emitRemoteDataApplied(): void {
    for (const listener of this.dataAppliedListeners) {
      try {
        listener();
      } catch {
        // 忽略单个订阅者异常
      }
    }
  }

  private patchState(partial: Partial<SyncRuntimeSnapshot>): void {
    this.state = { ...this.state, ...partial };
    this.emit();
  }

  private async getActiveCredentials(): Promise<DerivedSyncCredentials | null> {
    const secret = loadLocalSyncSecret();
    if (!secret) return null;
    if (this.cachedCreds && this.cachedCreds.secret === secret) {
      return this.cachedCreds.creds;
    }
    const creds = await deriveSyncCredentials(secret);
    this.cachedCreds = { secret, creds };
    return creds;
  }

  async hydrate(): Promise<SyncRuntimeSnapshot> {
    const [config, dirty] = await Promise.all([
      loadSyncConfig(),
      loadSyncDirtyQueue()
    ]);
    const hasSecret = Boolean(loadLocalSyncSecret());
    const enabled = config.enabled && hasSecret && Boolean(config.vaultId);
    const online = isNetworkOnline();

    this.patchState({
      enabled,
      vaultId: config.vaultId,
      vaultIdShort: config.vaultId ? config.vaultId.slice(0, 8) : '',
      deviceId: config.deviceId,
      endpointBase: config.endpointBase,
      syncAssetsMode: config.syncAssetsMode,
      lastSyncedAt: config.lastSyncedAt,
      lastPulledSeq: config.lastPulledSeq,
      pendingCount: dirty.length,
      isOnline: online,
      status: !enabled
        ? 'disabled'
        : !online && dirty.length > 0
          ? 'offline_queued'
          : 'idle'
    });

    this.attachLifecycleListeners();

    if (enabled && online) {
      void this.syncNow('init');
    }
    return this.getSnapshot();
  }

  private attachLifecycleListeners(): void {
    if (this.lifecycleAttached || typeof window === 'undefined') return;
    this.lifecycleAttached = true;

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.state.enabled) {
        void this.syncNow('visibility');
      }
    });

    window.addEventListener('online', () => {
      this.patchState({ isOnline: true });
      if (this.state.enabled) {
        void this.syncNow('online');
      }
    });

    window.addEventListener('offline', () => {
      this.patchState({
        isOnline: false,
        status:
          this.state.enabled && this.state.pendingCount > 0
            ? 'offline_queued'
            : this.state.status
      });
    });
  }

  /** 本地任意业务数据变更后调用：2.5s 防抖合并自动推送 */
  scheduleDebouncedPush(): void {
    if (!this.state.enabled) return;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      if (this.state.enabled) {
        void this.syncNow('debounced');
      }
    }, PUSH_DEBOUNCE_MS);
  }

  async enableWithSecret(
    rawSecret: string,
    options: { endpointBase?: string; syncAssetsMode?: SyncAssetsMode } = {}
  ): Promise<SyncRuntimeSnapshot> {
    const normalized = normalizeSyncSecret(rawSecret);
    const creds = await deriveSyncCredentials(normalized);
    const prev = await loadSyncConfig();
    const switchingVault = Boolean(prev.vaultId && prev.vaultId !== creds.vaultId);

    saveLocalSyncSecret(normalized);
    this.cachedCreds = { secret: normalized, creds };

    const nextConfig: SyncConfig = {
      ...prev,
      enabled: true,
      vaultId: creds.vaultId,
      endpointBase: options.endpointBase?.trim()
        ? options.endpointBase.trim().replace(/\/+$/, '')
        : prev.endpointBase,
      syncAssetsMode: options.syncAssetsMode ?? prev.syncAssetsMode,
      lastPulledSeq: switchingVault ? 0 : prev.lastPulledSeq,
      updatedAt: new Date().toISOString()
    };
    await saveSyncConfig(nextConfig);

    if (switchingVault) {
      await saveKnownRecordsMap({});
      await saveSyncDirtyQueue([]);
      await saveSyncTombstones({});
      await saveUploadedAssetIds(new Set());
      this.uploadedAssetsInSession.clear();
    }

    this.patchState({
      enabled: true,
      vaultId: nextConfig.vaultId,
      vaultIdShort: nextConfig.vaultId.slice(0, 8),
      deviceId: nextConfig.deviceId,
      endpointBase: nextConfig.endpointBase,
      syncAssetsMode: nextConfig.syncAssetsMode,
      lastPulledSeq: nextConfig.lastPulledSeq,
      lastError: null,
      status: 'idle'
    });

    this.attachLifecycleListeners();
    return this.syncNow('manual');
  }

  async updatePreferences(partial: {
    syncAssetsMode?: SyncAssetsMode;
    endpointBase?: string;
  }): Promise<SyncRuntimeSnapshot> {
    const prev = await loadSyncConfig();
    const next = await saveSyncConfig({
      ...prev,
      syncAssetsMode: partial.syncAssetsMode ?? prev.syncAssetsMode,
      endpointBase:
        partial.endpointBase !== undefined
          ? partial.endpointBase.trim() || undefined
          : prev.endpointBase
    });
    this.patchState({
      syncAssetsMode: next.syncAssetsMode,
      endpointBase: next.endpointBase
    });
    return this.getSnapshot();
  }

  async disableSync(options: { clearSecret?: boolean } = {}): Promise<SyncRuntimeSnapshot> {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    const prev = await loadSyncConfig();
    await saveSyncConfig({ ...prev, enabled: false });
    if (options.clearSecret) {
      saveLocalSyncSecret('');
      this.cachedCreds = null;
    }
    this.patchState({
      enabled: false,
      status: 'disabled',
      lastError: null
    });
    return this.getSnapshot();
  }

  async syncNow(
    _reason: 'manual' | 'visibility' | 'debounced' | 'online' | 'init' = 'manual'
  ): Promise<SyncRuntimeSnapshot> {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.runSyncCycle().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async runSyncCycle(): Promise<SyncRuntimeSnapshot> {
    const config = await loadSyncConfig();
    const creds = await this.getActiveCredentials();
    if (!config.enabled || !creds || !config.vaultId) {
      this.patchState({ enabled: false, status: 'disabled' });
      return this.getSnapshot();
    }

    const currentSnapshots = await collectLocalSyncRecords();
    const known = await loadKnownRecordsMap();
    const tombstones = await loadSyncTombstones();
    const prevDirty = await loadSyncDirtyQueue();
    let dirtyQueue = diffSnapshotsToDirtyEntries({
      current: currentSnapshots,
      known,
      existingDirty: prevDirty
    });
    await saveSyncDirtyQueue(dirtyQueue);

    if (!isNetworkOnline()) {
      this.patchState({
        isOnline: false,
        pendingCount: dirtyQueue.length,
        status: dirtyQueue.length > 0 ? 'offline_queued' : 'idle',
        lastError: null
      });
      return this.getSnapshot();
    }

    this.patchState({
      status: 'syncing',
      isOnline: true,
      pendingCount: dirtyQueue.length,
      lastError: null
    });

    try {
      const headers = {
        'Content-Type': 'application/json',
        'X-Sync-Vault': creds.vaultId,
        'X-Sync-Auth': creds.authToken
      };

      // 1. 增量 Pull（循环直至 hasMore=false）
      const isInitialVaultJoin = config.lastPulledSeq === 0;
      let latestSeq = config.lastPulledSeq;
      let hasMore = true;
      let remoteAppliedAny = false;
      const pushBackEntries: SyncDirtyEntry[] = [];

      while (hasMore) {
        const pullUrl = `${resolveSyncEndpointUrl('/pull', config.endpointBase)}?vaultId=${encodeURIComponent(
          creds.vaultId
        )}&since=${latestSeq}&limit=100`;
        const resp = await fetch(pullUrl, {
          method: 'GET',
          headers: {
            'X-Sync-Vault': creds.vaultId,
            'X-Sync-Auth': creds.authToken
          }
        });

        const payload = (await resp.json().catch(() => null)) as
          | SyncPullResponse
          | { ok?: false; error?: string; code?: string }
          | null;

        if (!resp.ok || !payload || !payload.ok) {
          const errMsg =
            (payload && 'error' in payload && payload.error) ||
            `拉取同步失败（HTTP ${resp.status}）`;
          throw new Error(errMsg);
        }

        for (const rec of payload.records) {
          let decryptedValue: unknown = null;
          if (!rec.deleted) {
            decryptedValue = await decryptSyncPayload<unknown>(
              rec.envelope,
              creds.encKey
            );
          }

          const mergeRes = await applyRemoteSyncRecord({
            domain: rec.domain,
            recordId: rec.recordId,
            updatedAt: rec.updatedAt,
            deleted: rec.deleted,
            value: decryptedValue,
            tombstones,
            preferRemoteIfFreshLocal: isInitialVaultJoin
          });

          const key = syncCompositeKey(rec.domain, rec.recordId);
          if (mergeRes.changedLocal) {
            remoteAppliedAny = true;
          }

          if (mergeRes.resultingDeleted) {
            delete known[key];
          } else if (mergeRes.resultingFingerprint) {
            known[key] = {
              updatedAt: mergeRes.resultingUpdatedAt,
              fingerprint: mergeRes.resultingFingerprint
            };
          }

          if (mergeRes.needsPushBack) {
            pushBackEntries.push({
              domain: rec.domain,
              recordId: rec.recordId,
              deleted: mergeRes.resultingDeleted,
              updatedAt: mergeRes.resultingUpdatedAt
            });
          } else {
            // 远端版本获胜，清除队列里同一条旧脏标记
            dirtyQueue = dirtyQueue.filter(
              (d) => !(d.domain === rec.domain && d.recordId === rec.recordId)
            );
          }
        }

        latestSeq = Math.max(latestSeq, payload.latestSeq);
        hasMore = payload.hasMore;
      }

      // 若合并过程中产生了需回推的新状态，重新收集一次最新本地快照
      const postPullSnapshots = remoteAppliedAny
        ? await collectLocalSyncRecords()
        : currentSnapshots;
      const snapshotByKey = new Map<string, LocalSyncRecordSnapshot>();
      for (const snap of postPullSnapshots) {
        snapshotByKey.set(syncCompositeKey(snap.domain, snap.recordId), snap);
      }

      dirtyQueue = diffSnapshotsToDirtyEntries({
        current: postPullSnapshots,
        known,
        existingDirty: [...dirtyQueue, ...pushBackEntries]
      });

      // 2. 分批加密并 Push（单批 ≤ MAX_SYNC_PUSH_BATCH）
      const pushUrl = resolveSyncEndpointUrl('/push', config.endpointBase);
      for (let i = 0; i < dirtyQueue.length; i += MAX_SYNC_PUSH_BATCH) {
        const chunk = dirtyQueue.slice(i, i + MAX_SYNC_PUSH_BATCH);
        const pushItems: SyncPushItem[] = [];

        for (const entry of chunk) {
          const key = syncCompositeKey(entry.domain, entry.recordId);
          const snap = snapshotByKey.get(key);
          const isDeleted = entry.deleted || !snap;
          const envelope = await encryptSyncPayload(
            isDeleted ? { deleted: true } : snap.value,
            creds.encKey
          );

          pushItems.push({
            domain: entry.domain,
            recordId: entry.recordId,
            updatedAt: entry.updatedAt,
            deleted: isDeleted,
            envelope
          });
        }

        const resp = await fetch(pushUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            vaultId: creds.vaultId,
            deviceId: config.deviceId,
            items: pushItems
          })
        });

        const pushJson = (await resp.json().catch(() => null)) as
          | SyncPushResponse
          | { ok?: false; error?: string }
          | null;

        if (!resp.ok || !pushJson || !pushJson.ok) {
          const errMsg =
            (pushJson && 'error' in pushJson && pushJson.error) ||
            `推送同步失败（HTTP ${resp.status}）`;
          throw new Error(errMsg);
        }

        latestSeq = Math.max(latestSeq, pushJson.latestSeq);
        for (const entry of chunk) {
          const key = syncCompositeKey(entry.domain, entry.recordId);
          const snap = snapshotByKey.get(key);
          if (entry.deleted || !snap) {
            delete known[key];
            tombstones[key] = entry.updatedAt;
          } else {
            known[key] = {
              updatedAt: entry.updatedAt,
              fingerprint: snap.fingerprint
            };
            delete tombstones[key];
          }
        }
      }

      // 3. 图片/切图按策略同步（超限整本大 PDF 自动跳过仅本机保留）
      const skippedLargeAssetCount = await this.syncEligibleImageBlobs(
        config,
        creds
      );

      const nowIso = new Date().toISOString();
      await Promise.all([
        saveKnownRecordsMap(known),
        saveSyncTombstones(tombstones),
        saveSyncDirtyQueue([]),
        saveSyncConfig({
          ...config,
          lastPulledSeq: latestSeq,
          lastSyncedAt: nowIso
        })
      ]);

      this.patchState({
        status: 'idle',
        lastPulledSeq: latestSeq,
        lastSyncedAt: nowIso,
        pendingCount: 0,
        skippedLargeAssetCount,
        lastError: null
      });

      if (remoteAppliedAny) {
        this.emitRemoteDataApplied();
      }

      return this.getSnapshot();
    } catch (error) {
      const message = error instanceof Error ? error.message : '同步发生未知异常';
      this.patchState({
        status: isNetworkOnline() ? 'error' : 'offline_queued',
        pendingCount: dirtyQueue.length,
        lastError: message
      });
      return this.getSnapshot();
    }
  }

  private async syncEligibleImageBlobs(
    config: SyncConfig,
    creds: DerivedSyncCredentials
  ): Promise<number> {
    if (config.syncAssetsMode === 'off') return 0;
    if (config.syncAssetsMode === 'wifi_only' && !isLikelyWifiOrDesktop()) {
      return 0;
    }

    const ready = await ensureDexieReady();
    if (!ready.ok || ready.fallbackToLocalStorage) return 0;

    const persistedUploaded = await loadUploadedAssetIds();
    for (const id of persistedUploaded) {
      this.uploadedAssetsInSession.add(id);
    }

    const assets = await db.assets.toArray();
    let skippedLarge = 0;
    let uploadedChanged = false;
    const blobUrl = resolveSyncEndpointUrl('/blob', config.endpointBase);

    for (const asset of assets) {
      if (this.uploadedAssetsInSession.has(asset.id)) continue;
      const isImage = asset.mimeType.startsWith('image/');
      if (!isImage || asset.size > MAX_SYNC_RAW_ASSET_BYTES) {
        skippedLarge += 1;
        continue;
      }

      try {
        const rawBuf = await asset.blob.arrayBuffer();
        const envelope = await encryptSyncBytes(
          new Uint8Array(rawBuf),
          creds.encKey,
          { compress: false }
        );
        const resp = await fetch(blobUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Sync-Vault': creds.vaultId,
            'X-Sync-Auth': creds.authToken
          },
          body: JSON.stringify({
            vaultId: creds.vaultId,
            assetId: asset.id,
            sizeBytes: asset.size,
            createdAt: asset.createdAt,
            envelope
          })
        });
        if (resp.ok) {
          this.uploadedAssetsInSession.add(asset.id);
          persistedUploaded.add(asset.id);
          uploadedChanged = true;
        }
      } catch {
        // 单张图片失败不阻塞主同步流程
      }
    }

    if (uploadedChanged) {
      await saveUploadedAssetIds(persistedUploaded);
    }

    return skippedLarge;
  }

  /**
   * 按需懒拉取远端加密图片块（当手机/PC 打开另一端拍的题图时按需解密落回 db.assets）
   */
  async fetchAssetBlobOnDemand(
    assetId: string,
    mimeType = 'image/jpeg'
  ): Promise<Blob | null> {
    const config = await loadSyncConfig();
    const creds = await this.getActiveCredentials();
    if (!config.enabled || !creds || config.syncAssetsMode === 'off') {
      return null;
    }

    const url = `${resolveSyncEndpointUrl('/blob', config.endpointBase)}?vaultId=${encodeURIComponent(
      creds.vaultId
    )}&assetId=${encodeURIComponent(assetId)}`;

    try {
      const resp = await fetch(url, {
        method: 'GET',
        headers: {
          'X-Sync-Vault': creds.vaultId,
          'X-Sync-Auth': creds.authToken
        }
      });
      if (!resp.ok) return null;
      const data = (await resp.json()) as {
        ok?: boolean;
        envelope?: EncryptedSyncEnvelope;
        createdAt?: string;
      };
      if (!data.ok || !data.envelope) return null;

      const bytes = await decryptSyncBytes(data.envelope, creds.encKey);
      const blob = new Blob([bytes], { type: mimeType });

      const ready = await ensureDexieReady();
      if (ready.ok && !ready.fallbackToLocalStorage) {
        await db.assets.put({
          id: assetId,
          mimeType,
          size: blob.size,
          blob,
          createdAt: data.createdAt || new Date().toISOString()
        });
      }
      // 远端拉回的图片已存在于云端，记录为已上传避免下次同步回传
      this.uploadedAssetsInSession.add(assetId);
      const persisted = await loadUploadedAssetIds();
      if (!persisted.has(assetId)) {
        persisted.add(assetId);
        await saveUploadedAssetIds(persisted);
      }
      return blob;
    } catch {
      return null;
    }
  }
}

export const syncEngine = new SyncEngineController();
