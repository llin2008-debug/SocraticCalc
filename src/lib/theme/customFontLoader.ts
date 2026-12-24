import {
  deleteAssetById,
  getAssetRecord,
  saveBlobAsAsset
} from '../db/assets';
import { ensureDexieReady } from '../db/migration';

export const CUSTOM_FONT_FACE_NAME = 'SocraticCustomFont';
export const MAX_CUSTOM_FONT_BYTES = 20 * 1024 * 1024;
const APPEARANCE_EVENT_NAME = 'socraticcalc:appearance-change';

const ALLOWED_FONT_EXTENSIONS = new Map<string, string>([
  ['.woff2', 'font/woff2'],
  ['.ttf', 'font/ttf'],
  ['.otf', 'font/otf']
]);

let loadedFontAssetId: string | null = null;

/**
 * 清洗用户输入的本机字体名，剔除 CSS 注入字符与注释标记，仅保留安全字体名称文本
 */
export function sanitizeCustomFontFamily(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/[;{}'"\\<>(),:@!?#$%^&*=~`|\[\]\r\n\t\0]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);
}

export function validateCustomFontFile(file: File): {
  mimeType: string;
} {
  const lowerName = file.name.trim().toLowerCase();
  let matchedMime: string | undefined;
  for (const [ext, mime] of ALLOWED_FONT_EXTENSIONS.entries()) {
    if (lowerName.endsWith(ext)) {
      matchedMime = mime;
      break;
    }
  }
  if (!matchedMime) {
    throw new Error('仅支持上传 .woff2、.ttf 或 .otf 格式的字体文件。');
  }
  if (file.size <= 0) {
    throw new Error('所选字体文件为空，请重新选择有效的字体文件。');
  }
  if (file.size > MAX_CUSTOM_FONT_BYTES) {
    throw new Error('字体文件体积不能超过 20 MB，请更换更精简的子集字体。');
  }
  return { mimeType: matchedMime };
}

function removeRegisteredCustomFontFaces(): void {
  if (typeof document === 'undefined' || !document.fonts) return;
  for (const face of Array.from(document.fonts)) {
    const cleanFamily = face.family.replace(/^['"]|['"]$/g, '');
    if (cleanFamily === CUSTOM_FONT_FACE_NAME) {
      document.fonts.delete(face);
    }
  }
}

function hasRegisteredCustomFontFace(): boolean {
  if (typeof document === 'undefined' || !document.fonts) return false;
  for (const face of Array.from(document.fonts)) {
    const cleanFamily = face.family.replace(/^['"]|['"]$/g, '');
    if (cleanFamily === CUSTOM_FONT_FACE_NAME && face.status === 'loaded') {
      return true;
    }
  }
  return false;
}

function dispatchAppearanceChange(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(APPEARANCE_EVENT_NAME));
  }
}

export function unregisterCustomFontFace(): void {
  removeRegisteredCustomFontFaces();
  loadedFontAssetId = null;
  dispatchAppearanceChange();
}

async function registerFontFaceFromBuffer(buffer: ArrayBuffer): Promise<void> {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) {
    throw new Error('当前浏览器不支持 FontFace 动态字体加载。');
  }
  const face = new FontFace(CUSTOM_FONT_FACE_NAME, buffer);
  await face.load();
  removeRegisteredCustomFontFaces();
  document.fonts.add(face);
  dispatchAppearanceChange();
}

/**
 * 上传本地字体文件并存入 Dexie assets 表，同时清理旧字体资产防垃圾累积
 */
export async function uploadCustomFontFile(
  file: File,
  previousAssetId?: string
): Promise<{ assetId: string; fontName: string }> {
  const { mimeType } = validateCustomFontFile(file);
  const arrayBuffer = await file.arrayBuffer();

  try {
    await registerFontFaceFromBuffer(arrayBuffer);
  } catch {
    throw new Error(
      '字体文件解析失败，请确认上传的是有效的 .woff2 / .ttf / .otf 字体文件。'
    );
  }

  const ready = await ensureDexieReady();
  if (!ready.ok || ready.fallbackToLocalStorage) {
    throw new Error('当前浏览器不支持 IndexedDB，无法离线保存自定义字体文件。');
  }

  const blob = new Blob([arrayBuffer], { type: mimeType });
  const saved = await saveBlobAsAsset(blob, {
    id: `font_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  });
  loadedFontAssetId = saved.id;

  if (previousAssetId && previousAssetId !== saved.id) {
    await deleteAssetById(previousAssetId);
  }

  return {
    assetId: saved.id,
    fontName: file.name
  };
}

/**
 * 应用水合后从 Dexie 异步加载并注册已保存的自定义字体（失败静默降级不报错）
 */
export async function hydrateCustomFontFromDexie(
  assetId?: string
): Promise<boolean> {
  const trimmedId = assetId?.trim();
  if (!trimmedId) {
    if (loadedFontAssetId !== null || hasRegisteredCustomFontFace()) {
      unregisterCustomFontFace();
    }
    return false;
  }

  if (loadedFontAssetId === trimmedId && hasRegisteredCustomFontFace()) {
    return true;
  }

  try {
    const ready = await ensureDexieReady();
    if (!ready.ok || ready.fallbackToLocalStorage) {
      return false;
    }
    const record = await getAssetRecord(trimmedId);
    if (!record) {
      return false;
    }
    const buffer = await record.blob.arrayBuffer();
    await registerFontFaceFromBuffer(buffer);
    loadedFontAssetId = trimmedId;
    return true;
  } catch {
    return false;
  }
}

export async function clearCustomFontAsset(assetId?: string): Promise<void> {
  unregisterCustomFontFace();
  if (assetId?.trim()) {
    await deleteAssetById(assetId.trim());
  }
}
