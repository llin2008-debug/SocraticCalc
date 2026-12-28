import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  FlaskConical,
  Layers,
  Loader2,
  Palette,
  Puzzle,
  RotateCcw,
  Trash2,
  Type,
  Upload,
  X
} from 'lucide-react';
import {
  BUILTIN_THEME_PRESETS,
  DEFAULT_APPEARANCE_CONFIG,
  normalizeCustomFontScope,
  resolveAppearanceTheme
} from '../../lib/theme/appearanceStorage';
import {
  clearCustomFontAsset,
  sanitizeCustomFontFamily,
  uploadCustomFontFile
} from '../../lib/theme/customFontLoader';
import type {
  AppearanceConfig,
  CustomFontScope,
  CustomThemeColors,
  ProseFontWeight,
  ThemePresetDefinition
} from '../../types/personalization';

const CUSTOM_FONT_SCOPE_OPTIONS: ReadonlyArray<{
  id: CustomFontScope;
  label: string;
}> = [
  { id: 'reading', label: '仅正文' },
  { id: 'reading-display', label: '正文+标题' },
  { id: 'global', label: '全局界面' }
];

export interface PersonalizationPopoverProps {
  open: boolean;
  appearance: AppearanceConfig;
  customThemes?: ThemePresetDefinition[];
  sidebarCollapsed?: boolean;
  onChange: React.Dispatch<React.SetStateAction<AppearanceConfig>>;
  onClose: () => void;
  onOpenPluginManager?: () => void;
  onOpenWidgetLab?: () => void;
}

const FONT_WEIGHT_OPTIONS: ReadonlyArray<{
  value: ProseFontWeight;
  label: string;
}> = [
  { value: 400, label: '常规 400' },
  { value: 500, label: '适中 500' },
  { value: 600, label: '偏粗 600' }
];

const COLOR_PICKER_FIELDS: ReadonlyArray<{
  key: keyof CustomThemeColors;
  label: string;
}> = [
  { key: 'frame', label: '外框底色' },
  { key: 'canvas', label: '画布背景' },
  { key: 'ink', label: '正文墨色' },
  { key: 'accent', label: '主强调色' }
];

export const PersonalizationPopover: React.FC<PersonalizationPopoverProps> = ({
  open,
  appearance,
  customThemes = [],
  sidebarCollapsed = false,
  onChange,
  onClose,
  onOpenPluginManager,
  onOpenWidgetLab
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const fontFileInputRef = useRef<HTMLInputElement | null>(null);
  const [localFontInput, setLocalFontInput] = useState(
    appearance.customFontFamily ?? ''
  );
  const [isUploadingFont, setIsUploadingFont] = useState(false);
  const [fontError, setFontError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setLocalFontInput(appearance.customFontFamily ?? '');
      setFontError(null);
    }
  }, [open, appearance.customFontFamily]);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('[data-personalization-trigger="true"]')) {
        return;
      }
      if (panelRef.current && !panelRef.current.contains(target)) {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const parchmentThemes = BUILTIN_THEME_PRESETS.filter(
    (p) => p.styleGroup === 'parchment'
  );
  const crispThemes = BUILTIN_THEME_PRESETS.filter(
    (p) => p.styleGroup === 'crisp'
  );
  const resolved = resolveAppearanceTheme(appearance, customThemes);
  const hasCustomColors = Object.keys(appearance.customColors ?? {}).length > 0;

  const renderPresetCard = (preset: ThemePresetDefinition) => {
    const isSelected = appearance.themeId === preset.id;
    const isCrisp = preset.styleGroup === 'crisp';
    return (
      <button
        key={preset.id}
        type="button"
        data-theme-preset={preset.id}
        onClick={() => handleSelectTheme(preset.id)}
        className={`flex items-start gap-2 rounded-xl border p-2 text-left transition-all ${
          isSelected
            ? 'border-accent bg-accent-soft/65 ring-1 ring-accent/30'
            : 'border-border bg-surface/50 hover:border-ink/25 hover:bg-surface'
        }`}
      >
        <span
          aria-hidden="true"
          className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center border shadow-inner ${
            isCrisp ? 'rounded-md' : 'rounded-xl'
          }`}
          style={{
            backgroundColor: preset.colors.frame,
            borderColor: preset.colors.border ?? 'rgba(0,0,0,0.14)'
          }}
        >
          <span
            className={`flex h-4 w-4 items-center justify-center border ${
              isCrisp ? 'rounded-[3px]' : 'rounded-[6px]'
            }`}
            style={{
              backgroundColor: preset.colors.canvas,
              borderColor: preset.colors.border ?? 'rgba(0,0,0,0.12)'
            }}
          >
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: preset.colors.accent }}
            />
          </span>
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1">
            <span className="truncate font-semibold text-ink">
              {preset.isCustomPlugin
                ? preset.name
                : preset.mode === 'dark'
                  ? '深色'
                  : '浅色'}
            </span>
            {isSelected && (
              <Check className="h-3.5 w-3.5 shrink-0 text-accent" />
            )}
          </div>
          <p className="mt-0.5 truncate text-[10px] text-muted">
            {preset.isCustomPlugin ? '自定义主题插件' : preset.name}
          </p>
        </div>
      </button>
    );
  };

  const handleSelectTheme = (themeId: string) => {
    onChange((prev) => ({
      ...prev,
      themeId,
      customColors: {}
    }));
  };

  const handleCustomColorChange = (
    key: keyof CustomThemeColors,
    hex: string
  ) => {
    onChange((prev) => ({
      ...prev,
      customColors: {
        ...prev.customColors,
        [key]: hex
      }
    }));
  };

  const handleLocalFontInputChange = (raw: string) => {
    setLocalFontInput(raw);
    setFontError(null);
    const cleaned = sanitizeCustomFontFamily(raw);
    onChange((prev) => ({
      ...prev,
      customFontFamily: cleaned || undefined
    }));
  };

  const handleFontFileSelected = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setFontError(null);
    setIsUploadingFont(true);
    try {
      const result = await uploadCustomFontFile(
        file,
        appearance.customFontAssetId
      );
      onChange((prev) => ({
        ...prev,
        customFontAssetId: result.assetId,
        customFontName: result.fontName
      }));
    } catch (error) {
      setFontError(
        error instanceof Error ? error.message : '字体文件加载失败，请重试。'
      );
    } finally {
      setIsUploadingFont(false);
    }
  };

  const handleClearCustomFont = async () => {
    setFontError(null);
    setLocalFontInput('');
    await clearCustomFontAsset(appearance.customFontAssetId);
    onChange((prev) => ({
      ...prev,
      customFontFamily: undefined,
      customFontAssetId: undefined,
      customFontName: undefined
    }));
  };

  const hasCustomFont = Boolean(
    appearance.customFontAssetId ||
      appearance.customFontFamily ||
      localFontInput.trim()
  );

  return (
    <>
      {/* 移动端与平板半透明遮罩 */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="sc-modal-backdrop fixed inset-0 z-40 bg-black/35 backdrop-blur-[1px] lg:hidden"
      />

      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="个性化外观与插件设置"
        className={`sc-popover-enter fixed inset-x-3 top-[52px] z-50 flex max-h-[min(78vh,620px)] flex-col overflow-y-auto rounded-2xl border border-border bg-canvas text-ink shadow-2xl sm:inset-x-auto sm:right-3 sm:w-[376px] lg:top-auto lg:right-auto lg:bottom-3 ${
          sidebarCollapsed ? 'lg:left-[72px]' : 'lg:left-[256px]'
        }`}
      >
        {/* 顶栏 */}
        <div className="sticky top-0 z-10 flex shrink-0 items-center justify-between border-b border-ink/10 bg-surface/95 px-4 py-2.5 backdrop-blur">
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 text-accent" />
            <h2 className="text-sm font-semibold text-ink">个性化与外观</h2>
          </div>
          <button
            type="button"
            aria-label="关闭个性化面板"
            onClick={onClose}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-ink/5 hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 主体内容 */}
        <div className="space-y-4 px-4 py-3.5 text-xs">
          {/* 1. 主题预设（2 套风格 × 明暗 = 4 版 + 自定义 theme 插件） */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-ink">主题色板</span>
              <span className="text-[11px] text-muted">
                {resolved.mode === 'dark' ? '深色模式' : '浅色模式'}
              </span>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between px-0.5 text-[10px] text-muted">
                <span className="font-semibold text-ink/80">书院温润</span>
                <span>柔和纸感 · 12/16px 圆角</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {parchmentThemes.map(renderPresetCard)}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between px-0.5 text-[10px] text-muted">
                <span className="font-semibold text-ink/80">清爽锐利</span>
                <span>现代锐利 · 8/10px 圆角</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {crispThemes.map(renderPresetCard)}
              </div>
            </div>

            {customThemes.length > 0 && (
              <div className="space-y-1.5">
                <div className="px-0.5 text-[10px] font-semibold text-ink/80">
                  自定义主题插件
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {customThemes.map(renderPresetCard)}
                </div>
              </div>
            )}

            {/* 自定义颜色微调 */}
            <div className="rounded-xl border border-ink/10 bg-surface/45 p-2.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-medium text-muted">
                  自定义调色（实时预览）
                </span>
                {hasCustomColors && (
                  <button
                    type="button"
                    onClick={() =>
                      onChange((prev) => ({ ...prev, customColors: {} }))
                    }
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-accent hover:bg-accent-soft"
                  >
                    <RotateCcw className="h-2.5 w-2.5" />
                    <span>重置配色</span>
                  </button>
                )}
              </div>
              <div className="grid grid-cols-4 gap-2">
                {COLOR_PICKER_FIELDS.map((field) => {
                  const currentVal = resolved.colors[field.key];
                  return (
                    <label
                      key={field.key}
                      className="flex cursor-pointer flex-col items-center gap-1"
                    >
                      <input
                        type="color"
                        aria-label={field.label}
                        value={currentVal}
                        onChange={(e) =>
                          handleCustomColorChange(field.key, e.target.value)
                        }
                        className="h-7 w-full cursor-pointer rounded-lg border border-ink/15 bg-transparent p-0.5"
                      />
                      <span className="text-[10px] text-muted">
                        {field.label}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          </section>

          {/* 2. 排版与数学公式缩放 */}
          <section className="space-y-2.5 border-t border-ink/10 pt-3">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-semibold text-ink">
                <Type className="h-3.5 w-3.5 text-accent" />
                <span>数理阅读排版</span>
              </span>
              <button
                type="button"
                onClick={() =>
                  onChange((prev) => ({
                    ...prev,
                    fontSize: DEFAULT_APPEARANCE_CONFIG.fontSize,
                    fontWeight: DEFAULT_APPEARANCE_CONFIG.fontWeight,
                    katexScale: DEFAULT_APPEARANCE_CONFIG.katexScale,
                    fontStyle: DEFAULT_APPEARANCE_CONFIG.fontStyle
                  }))
                }
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-muted hover:bg-ink/5 hover:text-ink"
              >
                <RotateCcw className="h-2.5 w-2.5" />
                <span>恢复默认</span>
              </button>
            </div>

            {/* 正文字号 */}
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span className="text-muted">正文字号</span>
                <span className="font-mono font-semibold tabular-nums text-ink">
                  {appearance.fontSize}px
                </span>
              </div>
              <input
                type="range"
                aria-label="正文字号"
                min={14}
                max={20}
                step={1}
                value={appearance.fontSize}
                onChange={(e) => {
                  const nextSize = Number(e.target.value);
                  onChange((prev) => ({ ...prev, fontSize: nextSize }));
                }}
                className="w-full accent-[rgb(var(--color-accent))]"
              />
            </div>

            {/* 正文字重 */}
            <div>
              <span className="mb-1 block text-[11px] text-muted">
                正文字重
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {FONT_WEIGHT_OPTIONS.map((opt) => {
                  const active = appearance.fontWeight === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      data-font-weight={opt.value}
                      onClick={() =>
                        onChange((prev) => ({
                          ...prev,
                          fontWeight: opt.value
                        }))
                      }
                      className={`rounded-xl border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                        active
                          ? 'border-accent bg-accent-soft text-accent font-semibold'
                          : 'border-ink/10 bg-surface/60 text-muted hover:text-ink'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* KaTeX 公式缩放 */}
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span className="text-muted">KaTeX 公式缩放</span>
                <span className="font-mono font-semibold tabular-nums text-ink">
                  {appearance.katexScale.toFixed(2)}×
                </span>
              </div>
              <input
                type="range"
                aria-label="KaTeX 公式缩放"
                min={0.95}
                max={1.25}
                step={0.05}
                value={appearance.katexScale}
                onChange={(e) => {
                  const nextScale = Number(e.target.value);
                  onChange((prev) => ({
                    ...prev,
                    katexScale: nextScale
                  }));
                }}
                className="w-full accent-[rgb(var(--color-accent))]"
              />
            </div>

            {/* 字体风格 */}
            <div>
              <span className="mb-1 block text-[11px] text-muted">
                阅读字体风格
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'serif', label: '书卷衬线（思源宋体）' },
                    { id: 'sans', label: '清晰无衬线' }
                  ] as const
                ).map((item) => {
                  const active = appearance.fontStyle === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() =>
                        onChange((prev) => ({ ...prev, fontStyle: item.id }))
                      }
                      className={`rounded-xl border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                        active
                          ? 'border-accent bg-accent-soft text-accent font-semibold'
                          : 'border-ink/10 bg-surface/60 text-muted hover:text-ink'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 自定义字体（本机字体名 + 上传本地字体文件） */}
            <div className="space-y-2 rounded-xl border border-ink/10 bg-surface/45 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-muted">
                  自定义字体（优先于预设字体栈）
                </span>
                {hasCustomFont && (
                  <button
                    type="button"
                    aria-label="清除自定义字体"
                    data-custom-font-clear="true"
                    onClick={() => void handleClearCustomFont()}
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-rose-600 transition-colors hover:bg-rose-500/10 dark:text-rose-400"
                  >
                    <Trash2 className="h-2.5 w-2.5" />
                    <span>清除</span>
                  </button>
                )}
              </div>

              <input
                type="text"
                aria-label="自定义本机字体名"
                data-custom-font-input="true"
                value={localFontInput}
                onChange={(e) => handleLocalFontInputChange(e.target.value)}
                maxLength={64}
                placeholder="输入本机字体名，如 Georgia / LXGW WenKai"
                className="w-full rounded-lg border border-ink/15 bg-canvas px-2.5 py-1.5 text-[11px] text-ink placeholder:text-muted/70 focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent/25"
              />

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fontFileInputRef}
                  type="file"
                  accept=".woff2,.ttf,.otf"
                  aria-label="上传自定义字体文件"
                  data-custom-font-file-input="true"
                  onChange={(e) => void handleFontFileSelected(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={isUploadingFont}
                  onClick={() => fontFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-ink/15 bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:border-accent/40 hover:text-accent disabled:opacity-50"
                >
                  {isUploadingFont ? (
                    <Loader2 className="h-3 w-3 animate-spin text-accent" />
                  ) : (
                    <Upload className="h-3 w-3 text-accent" />
                  )}
                  <span>上传字体 (.woff2/.ttf/.otf)</span>
                </button>

                {appearance.customFontAssetId && (
                  <span
                    data-custom-font-badge="true"
                    className="max-w-[175px] truncate rounded-md bg-accent-soft px-2 py-0.5 text-[10px] font-medium text-accent"
                    title={appearance.customFontName || '自定义字体文件'}
                  >
                    已上传：{appearance.customFontName || '自定义字体'}
                  </span>
                )}
              </div>

              {fontError && (
                <p className="rounded-lg bg-rose-500/10 px-2 py-1 text-[10px] text-rose-700 dark:text-rose-300">
                  {fontError}
                </p>
              )}

              <div className="space-y-1.5 border-t border-ink/10 pt-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-medium text-muted">
                    作用范围
                  </span>
                  <span className="text-[10px] text-muted/80">
                    {!hasCustomFont
                      ? '设置上方字体后生效'
                      : normalizeCustomFontScope(appearance.customFontScope) === 'global'
                        ? '公式与代码字体保持独立'
                        : '实时应用并保存'}
                  </span>
                </div>
                <div
                  role="group"
                  aria-label="自定义字体作用范围"
                  data-custom-font-scope-group="true"
                  className="grid grid-cols-3 gap-1 rounded-lg bg-canvas/80 p-0.5 ring-1 ring-inset ring-ink/10"
                >
                  {CUSTOM_FONT_SCOPE_OPTIONS.map((item) => {
                    const active =
                      normalizeCustomFontScope(appearance.customFontScope) ===
                      item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-custom-font-scope={item.id}
                        aria-pressed={active}
                        onClick={() =>
                          onChange((prev) => ({
                            ...prev,
                            customFontScope: item.id
                          }))
                        }
                        className={`sc-pressable min-h-[26px] rounded-md px-1.5 py-1 text-[10px] font-medium transition-colors ${
                          active
                            ? 'bg-accent-soft text-accent ring-1 ring-inset ring-accent/25'
                            : 'text-muted hover:text-ink'
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>

          {/* 3. 内置功能插件与声明式插件管理 */}
          <section className="space-y-2 border-t border-ink/10 pt-3">
            <span className="flex items-center gap-1.5 font-semibold text-ink">
              <Puzzle className="h-3.5 w-3.5 text-accent" />
              <span>内置插件与扩展</span>
            </span>

            <div className="flex items-center justify-between gap-2 rounded-xl border border-ink/10 bg-surface/50 px-3 py-2">
              <div className="min-w-0">
                <p className="font-semibold text-ink">抽认卡（Flashcard）</p>
                <p className="text-[10px] text-muted">
                  间隔重复记忆卡片 · 对话气泡一键制卡
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={appearance.flashcardPluginEnabled}
                aria-label="切换内置抽认卡插件"
                onClick={() =>
                  onChange((prev) => ({
                    ...prev,
                    flashcardPluginEnabled: !prev.flashcardPluginEnabled
                  }))
                }
                className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                  appearance.flashcardPluginEnabled
                    ? 'justify-end bg-accent'
                    : 'justify-start bg-ink/25'
                }`}
              >
                <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
              </button>
            </div>

            {onOpenPluginManager && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenPluginManager();
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-accent/30 bg-accent-soft/60 px-3 py-2 text-xs font-semibold text-accent transition-colors hover:bg-accent-soft"
              >
                <Layers className="h-3.5 w-3.5" />
                <span>打开创造工坊（插件与 Skill 管理）</span>
              </button>
            )}

            {onOpenWidgetLab && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenWidgetLab();
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-ink/15 bg-surface/70 px-3 py-2 text-xs font-semibold text-ink transition-colors hover:border-accent/35 hover:text-accent"
              >
                <FlaskConical className="h-3.5 w-3.5 text-accent" />
                <span>打开创造工坊（交互实验台）</span>
              </button>
            )}
          </section>
        </div>
      </div>
    </>
  );
};
