import { useEffect, useState } from 'react';
import { db, type AssetRecord } from './database';

export function generateAssetId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `asset_${crypto.randomUUID()}`;
  }
  return `asset_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * 将 Base64 DataURL 同步解码为二进制 Blob（避免 fetch(dataUrl) 兼容性或 CSP 问题）
 */
export function dataUrlToBlob(dataUrl: string): { blob: Blob; mimeType: string } {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('无效的 DataURL 格式。');
  }
  const header = dataUrl.slice(0, commaIdx);
  const base64Body = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/^data:([^;]+)/i);
  const mimeType = mimeMatch?.[1]?.trim() || 'image/jpeg';

  const binary = atob(base64Body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return {
    blob: new Blob([bytes], { type: mimeType }),
    mimeType
  };
}

/**
 * 将 Blob 异步编码为 Base64 DataURL（仅在多模态请求发包或 JSON 全量备份导出时按需转换）
 */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Blob 编码为 DataURL 失败。'));
      }
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error('读取 Blob 资源失败。'));
    };
    reader.readAsDataURL(blob);
  });
}

export async function saveDataUrlAsAsset(
  dataUrl: string,
  meta: {
    id?: string;
    sessionId?: string;
    questionId?: string;
    width?: number;
    height?: number;
    createdAt?: string;
  } = {}
): Promise<AssetRecord> {
  const { blob, mimeType } = dataUrlToBlob(dataUrl);
  const record: AssetRecord = {
    id: meta.id?.trim() || generateAssetId(),
    sessionId: meta.sessionId,
    questionId: meta.questionId,
    mimeType,
    size: blob.size,
    width: meta.width,
    height: meta.height,
    blob,
    createdAt: meta.createdAt || new Date().toISOString()
  };

  await db.assets.put(record);
  return record;
}

export async function saveBlobAsAsset(
  blob: Blob,
  meta: {
    id?: string;
    sessionId?: string;
    questionId?: string;
    width?: number;
    height?: number;
    createdAt?: string;
  } = {}
): Promise<AssetRecord> {
  const record: AssetRecord = {
    id: meta.id?.trim() || generateAssetId(),
    sessionId: meta.sessionId,
    questionId: meta.questionId,
    mimeType: blob.type || 'image/jpeg',
    size: blob.size,
    width: meta.width,
    height: meta.height,
    blob,
    createdAt: meta.createdAt || new Date().toISOString()
  };

  await db.assets.put(record);
  return record;
}

export const LOCAL_SYNC_SECRET_STORAGE_KEY_HINT = 'socraticcalc_sync_secret_local_v1';

/** 并发去重表：仅合并进行中的远端拉图请求，无论成功或失败均在 finally 清理，绝不缓存失败 Promise */
const inFlightRemoteAssetFetches = new Map<
  string,
  Promise<AssetRecord | undefined>
>();

export type RemoteAssetBlobFetcher = (assetId: string) => Promise<Blob | null>;

function hasLocalSyncSecret(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(
      window.localStorage.getItem(LOCAL_SYNC_SECRET_STORAGE_KEY_HINT)?.trim()
    );
  } catch {
    return false;
  }
}

/**
 * 带并发去重的按需远端图片拉取（测试与生产共用）：
 * - 多个组件同时请求同一 assetId 时复用同一个进行中 Promise
 * - 无论成功、返回 null 或网络异常，均在 finally 删除 key，保证离线恢复后再次查看可重新拉取
 */
export function fetchAssetWithDedupe(
  assetId: string,
  fetcher: () => Promise<AssetRecord | undefined>,
  inFlightMap: Map<string, Promise<AssetRecord | undefined>> = inFlightRemoteAssetFetches
): Promise<AssetRecord | undefined> {
  const existing = inFlightMap.get(assetId);
  if (existing) return existing;

  const task = Promise.resolve()
    .then(fetcher)
    .catch(() => undefined)
    .finally(() => {
      inFlightMap.delete(assetId);
    });

  inFlightMap.set(assetId, task);
  return task;
}

async function fetchRemoteAssetIfSyncEnabled(
  assetId: string
): Promise<AssetRecord | undefined> {
  if (!assetId || !hasLocalSyncSecret()) return undefined;
  return fetchAssetWithDedupe(assetId, async () => {
    const { syncEngine } = await import('../sync/syncEngine');
    const blob = await syncEngine.fetchAssetBlobOnDemand(assetId);
    if (!blob) return undefined;
    try {
      const stored = await db.assets.get(assetId);
      if (stored) return stored;
    } catch {
      // Dexie 读取失败时直接返回内存 Blob 包装
    }
    return {
      id: assetId,
      mimeType: blob.type || 'image/jpeg',
      size: blob.size,
      blob,
      createdAt: new Date().toISOString()
    };
  });
}

export async function getAssetRecord(
  assetId: string
): Promise<AssetRecord | undefined> {
  if (!assetId) return undefined;
  try {
    const local = await db.assets.get(assetId);
    if (local) return local;
  } catch {
    // 忽略局部 Dexie 异常，继续尝试按需远端兜底
  }
  return fetchRemoteAssetIfSyncEnabled(assetId);
}

export async function getAssetAsDataUrl(assetId: string): Promise<string | null> {
  const record = await getAssetRecord(assetId);
  if (!record) return null;
  try {
    return await blobToDataUrl(record.blob);
  } catch {
    return null;
  }
}

export async function deleteAssetById(assetId: string): Promise<void> {
  if (!assetId) return;
  try {
    await db.assets.delete(assetId);
  } catch {
    // 忽略局部清理异常
  }
}

export async function deleteAssetsByQuestionIds(
  questionIds: string[]
): Promise<void> {
  if (questionIds.length === 0) return;
  try {
    for (const qId of questionIds) {
      await db.assets.where('questionId').equals(qId).delete();
    }
  } catch {
    // 忽略局部清理异常
  }
}

export async function deleteAssetsBySessionId(sessionId: string): Promise<void> {
  if (!sessionId) return;
  try {
    await db.assets
      .where('sessionId')
      .equals(sessionId)
      .filter((asset) => !asset.questionId)
      .delete();
  } catch {
    // 忽略局部清理异常
  }
}

/**
 * 安全读取 Dexie Blob 并生成 ObjectURL；组件卸载或 assetId 变更时严格 revokeObjectURL 防内存泄漏
 */
export function useAssetObjectUrl(
  assetId?: string | null,
  fallbackDataUrl?: string | null
): string | null {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let createdUrl: string | null = null;

    if (!assetId) {
      setObjectUrl(null);
      return;
    }

    void getAssetRecord(assetId)
      .then((record) => {
        if (cancelled) return;
        if (!record) {
          setObjectUrl(null);
          return;
        }
        createdUrl = URL.createObjectURL(record.blob);
        setObjectUrl(createdUrl);
      })
      .catch(() => {
        if (!cancelled) {
          setObjectUrl(null);
        }
      });

    return () => {
      cancelled = true;
      if (createdUrl) {
        const urlToRevoke = createdUrl;
        createdUrl = null;
        window.setTimeout(() => {
          URL.revokeObjectURL(urlToRevoke);
        }, 150);
      }
    };
  }, [assetId]);

  return objectUrl ?? fallbackDataUrl ?? null;
}
