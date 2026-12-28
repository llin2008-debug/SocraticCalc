import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildFullBackupPayload,
  sanitizeSettingsForBackup
} from '../src/lib/db/backup.ts';
import { resetDexieReadyForReload } from '../src/lib/db/migration.ts';
import { computeNextFlashcardSchedule } from '../src/lib/plugins/flashcardService.ts';
import {
  expandActivePlugins,
  validateDeclarativePlugin,
  validateImportableDeclarativePluginJson,
  validateWidgetHtmlFragment
} from '../src/lib/plugins/pluginRepo.ts';
import type { BundlePlugin } from '../src/types/plugin';
import type { AppSettings } from '../src/types/settings';

function createMockWindowWithLocalStorage(initial: Record<string, string>) {
  const store = new Map<string, string>(Object.entries(initial));
  const localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (idx: number) => Array.from(store.keys())[idx] ?? null,
    get length() {
      return store.size;
    }
  };
  return { localStorage };
}

describe('pluginRepo security gates and bundle expansion', () => {
  it('blocks <script>, <html>, <body>, <!doctype>, <head>, <base> and meta refresh in widget HTML fragments', () => {
    const forbiddenFragments = [
      '<div>ok</div><script>alert(1)</script>',
      '<SCRIPT src="https://evil.invalid/x.js"></SCRIPT>',
      '<html><body><div>hi</div></body></html>',
      '<body><p>content</p></body>',
      '<!doctype html><div>x</div>',
      '<head><title>bad</title></head>',
      '<base href="https://evil.invalid/">',
      '<meta http-equiv="refresh" content="0;url=https://evil.invalid/">'
    ];

    for (const html of forbiddenFragments) {
      const check = validateWidgetHtmlFragment(html);
      assert.equal(check.ok, false, `Should reject fragment: ${html}`);

      const pluginCheck = validateDeclarativePlugin({
        id: 'custom-widget-bad',
        type: 'widget',
        name: '测试恶意片段',
        enabled: true,
        config: {
          html,
          css: '',
          js: ''
        }
      });
      assert.equal(pluginCheck.ok, false, `Plugin should reject fragment: ${html}`);
    }
  });

  it('rejects executable payloads outside widget html/css/js and prototype pollution keys', () => {
    const badGem = validateDeclarativePlugin({
      id: 'custom-gem-bad',
      type: 'gem',
      name: '危险导师',
      enabled: true,
      config: {
        strategyPrompt: '<script>alert(1)</script>'
      }
    });
    assert.equal(badGem.ok, false);

    const badProps = validateDeclarativePlugin({
      id: 'custom-widget-bad-props',
      type: 'widget',
      name: '危险属性组件',
      enabled: true,
      config: {
        html: '<div>safe</div>',
        css: '',
        js: '',
        defaultProps: { note: 'onerror=alert(1)' }
      }
    });
    assert.equal(badProps.ok, false);

    const protoRaw = JSON.parse(
      '{"id":"custom-gem-proto","type":"gem","name":"污染测试","enabled":true,"__proto__":{"polluted":true},"config":{"strategyPrompt":"ok"}}'
    );
    assert.equal(validateDeclarativePlugin(protoRaw).ok, false);
  });

  it('enforces UTF-8 byte limits (including multibyte Chinese) and blocks forged builtin IDs', () => {
    // 150 个汉字约 450 UTF-8 字节，字符数小于 300 但字节数超过 maxBytes=300
    const chineseDesc = '高'.repeat(150);
    const oversizedJson = JSON.stringify({
      id: 'custom-gem-size',
      type: 'gem',
      name: '超限插件',
      description: chineseDesc,
      enabled: true,
      config: {
        strategyPrompt: '保持防剧透引导。'
      }
    });
    assert.ok(oversizedJson.length < 300, 'String length should be below 300 chars');
    assert.ok(
      new TextEncoder().encode(oversizedJson).byteLength > 300,
      'UTF-8 byte length should exceed 300 bytes'
    );

    const sizeCheck = validateImportableDeclarativePluginJson(oversizedJson, {
      maxBytes: 300,
      maxWidgetBytes: 500
    });
    assert.equal(sizeCheck.ok, false);
    assert.match(sizeCheck.ok ? '' : sizeCheck.error, /体积超出/);

    const forgedBuiltin = validateImportableDeclarativePluginJson(
      JSON.stringify({
        id: 'custom-gem-forged',
        type: 'gem',
        name: '伪造内置',
        builtin: true,
        config: { strategyPrompt: 'ok' }
      })
    );
    assert.equal(forgedBuiltin.ok, false);

    const reservedPrefix = validateImportableDeclarativePluginJson(
      JSON.stringify({
        id: 'builtin-gem-fake',
        type: 'gem',
        name: '保留前缀冲突',
        config: { strategyPrompt: 'ok' }
      })
    );
    assert.equal(reservedPrefix.ok, false);
  });

  it('accepts safe widget fragment and atomically expands/revokes bundle plugins', () => {
    const validWidget = validateDeclarativePlugin({
      id: 'custom-widget-safe',
      type: 'widget',
      name: '安全交互小组件',
      enabled: true,
      config: {
        html: '<div class="box"><input type="range" min="0" max="10" /></div>',
        css: '.box { padding: 8px; }',
        js: 'console.log("safe");'
      }
    });
    assert.equal(validWidget.ok, true);

    const bundle: BundlePlugin = {
      id: 'custom-bundle-atomic',
      type: 'bundle',
      name: '原子组合包',
      enabled: true,
      updatedAt: '2026-12-20T00:00:00.000Z',
      config: {
        gem: {
          badge: '冲刺',
          strategyPrompt: '严守防剧透原则。'
        },
        theme: {
          mode: 'light',
          colors: {
            frame: '#efebe2',
            canvas: '#fbf9f5',
            surface: '#f5f1e8',
            ink: '#1c1a17',
            muted: '#6e675e',
            accent: '#a65d37'
          }
        },
        'symbol-pack': {
          groupLabel: '冲刺符号',
          items: [{ id: 'lim', label: 'lim', latex: '\\lim_{x\\to 0}' }]
        },
        quickCommands: ['帮我拆解起手式', '检查边界与 +C']
      }
    };

    const expanded = expandActivePlugins([bundle]);
    assert.equal(expanded.enabledGems.length, 1);
    assert.equal(expanded.enabledGems[0].id, 'custom-bundle-atomic:gem');
    assert.equal(expanded.customThemes.length, 1);
    assert.equal(expanded.customThemes[0].id, 'custom-bundle-atomic:theme');
    assert.equal(expanded.extraSymbolGroups.length, 1);
    assert.equal(expanded.extraSymbolGroups[0].id, 'custom-bundle-atomic:symbol-pack');
    assert.equal(expanded.quickCommands.length, 2);
    assert.equal(expanded.quickCommands[0].id, 'custom-bundle-atomic:cmd:0');

    // 关闭组合包后，所有派生能力应原子撤回
    const disabled = expandActivePlugins([{ ...bundle, enabled: false }]);
    assert.equal(disabled.enabledGems.length, 0);
    assert.equal(disabled.customThemes.length, 0);
    assert.equal(disabled.extraSymbolGroups.length, 0);
    assert.equal(disabled.quickCommands.length, 0);
  });
});

describe('backup payload sanitization', () => {
  it('strips apiKey from settings via sanitizeSettingsForBackup', () => {
    const secret = 'sk-test-secret-do-not-export-123456';
    const settings: AppSettings = {
      modelConfig: {
        baseUrl: 'https://api.example.invalid/v1',
        apiKey: secret,
        model: 'demo-model',
        demoMode: false
      },
      toneConfig: {
        preset: 'rigorous',
        customNote: '言简意赅'
      },
      enableRag: true
    };

    const sanitized = sanitizeSettingsForBackup(settings);
    const serialized = JSON.stringify(sanitized);
    assert.equal(sanitized.modelConfig.baseUrl, settings.modelConfig.baseUrl);
    assert.equal(sanitized.modelConfig.model, settings.modelConfig.model);
    assert.equal(sanitized.enableRag, true);
    assert.equal('apiKey' in sanitized.modelConfig, false);
    assert.ok(!serialized.includes(secret));
  });

  it('excludes apiKey, bochaApiKey and tavilyApiKey from full backup payload', async () => {
    const prevWindow = (globalThis as { window?: unknown }).window;
    const llmSecret = 'sk-live-placeholder-llm-987654321';
    const bochaSecret = 'bocha-secret-placeholder-111222';
    const tavilySecret = 'tvly-secret-placeholder-333444';

    const mockWindow = createMockWindowWithLocalStorage({
      socraticcalc_settings_v1: JSON.stringify({
        modelConfig: {
          baseUrl: 'https://api.example.invalid/v1',
          apiKey: llmSecret,
          model: 'test-model',
          demoMode: false
        },
        toneConfig: {
          preset: 'encouraging',
          customNote: ''
        },
        enableRag: true
      }),
      socraticcalc_search_config_v1: JSON.stringify({
        bochaApiKey: bochaSecret,
        tavilyApiKey: tavilySecret,
        preferredProvider: 'bocha',
        quotaTier: 'standard'
      })
    });

    (globalThis as { window?: unknown }).window = mockWindow;
    resetDexieReadyForReload();

    try {
      const payload = await buildFullBackupPayload();
      const json = JSON.stringify(payload);

      assert.ok(!json.includes('apiKey'), 'Backup JSON must not contain apiKey field');
      assert.ok(
        !json.includes('bochaApiKey'),
        'Backup JSON must not contain bochaApiKey field'
      );
      assert.ok(
        !json.includes('tavilyApiKey'),
        'Backup JSON must not contain tavilyApiKey field'
      );
      assert.ok(!json.includes(llmSecret));
      assert.ok(!json.includes(bochaSecret));
      assert.ok(!json.includes(tavilySecret));
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
      resetDexieReadyForReload();
    }
  });
});

describe('SM-2 flashcard scheduling', () => {
  it('advances intervals monotonically (0 -> 3 -> 7 -> 15 -> 30 -> 60) on good ratings', () => {
    const baseTime = Date.parse('2026-12-20T00:00:00.000Z');
    let state = { intervalDays: 0, repetitions: 0, easeFactor: 2.5 };
    const expectedIntervals = [3, 7, 15, 30, 60, 60];

    for (let i = 0; i < expectedIntervals.length; i += 1) {
      const next = computeNextFlashcardSchedule(state, 'good', baseTime);
      assert.equal(next.intervalDays, expectedIntervals[i]);
      assert.equal(next.repetitions, i + 1);
      assert.ok(next.easeFactor >= state.easeFactor);
      assert.ok(next.easeFactor <= 3.0);
      assert.ok(Number.isFinite(next.intervalDays));
      assert.ok(Number.isFinite(next.easeFactor));
      assert.ok(Date.parse(next.dueAt) > baseTime);
      state = {
        intervalDays: next.intervalDays,
        repetitions: next.repetitions,
        easeFactor: next.easeFactor
      };
    }
  });

  it('resets properly on again and schedules 1-day review on hard with lower ease floor 1.3', () => {
    const baseTime = Date.parse('2026-12-20T00:00:00.000Z');
    const hardNext = computeNextFlashcardSchedule(
      { intervalDays: 7, repetitions: 2, easeFactor: 2.5 },
      'hard',
      baseTime
    );
    assert.equal(hardNext.intervalDays, 1);
    assert.ok(hardNext.repetitions >= 1);
    assert.equal(hardNext.easeFactor, 2.4);

    const againNext = computeNextFlashcardSchedule(
      { intervalDays: 15, repetitions: 4, easeFactor: 1.35 },
      'again',
      baseTime
    );
    assert.equal(againNext.intervalDays, 0);
    assert.equal(againNext.repetitions, 0);
    assert.equal(againNext.easeFactor, 1.3);
    assert.equal(againNext.dueAt, new Date(baseTime).toISOString());
  });

  it('never produces NaN or negative intervals under malformed or extreme inputs', () => {
    const baseTime = Date.parse('2026-12-20T00:00:00.000Z');
    let state = {
      intervalDays: -10,
      repetitions: Number.NaN,
      easeFactor: Number.NaN
    };

    for (let i = 0; i < 20; i += 1) {
      const next = computeNextFlashcardSchedule(state, 'again', baseTime);
      assert.ok(Number.isFinite(next.intervalDays) && next.intervalDays >= 0);
      assert.ok(Number.isFinite(next.repetitions) && next.repetitions >= 0);
      assert.ok(
        Number.isFinite(next.easeFactor) &&
          next.easeFactor >= 1.3 &&
          next.easeFactor <= 3.0
      );
      state = next;
    }

    for (let i = 0; i < 20; i += 1) {
      const next = computeNextFlashcardSchedule(state, 'good', baseTime);
      assert.ok(Number.isFinite(next.intervalDays) && next.intervalDays >= 0);
      assert.ok(next.intervalDays <= 60);
      assert.ok(Number.isFinite(next.repetitions) && next.repetitions >= 1);
      assert.ok(
        Number.isFinite(next.easeFactor) &&
          next.easeFactor >= 1.3 &&
          next.easeFactor <= 3.0
      );
      state = next;
    }
  });
});

describe('Phase 1 static guardrails (colors, single export choke point, line-clamp padding)', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  function collectSourceFiles(dir: string): string[] {
    const results: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        results.push(...collectSourceFiles(fullPath));
      } else if (/\.(ts|tsx)$/.test(entry.name)) {
        results.push(fullPath);
      }
    }
    return results;
  }

  const FORBIDDEN_COLOR_RE =
    /(?<![a-zA-Z0-9-])(?:bg|text|border|ring|from|to|via|divide|outline|fill|stroke|decoration|placeholder|caret|accent)-(?:slate|indigo)(?:-\d+(?:\/\d+)?)?(?![a-zA-Z0-9-])/;
  const INVALID_OPACITY_RE = /\bbg-[a-z]+-\d+\/150\b/;
  const NAKED_DOWNLOAD_RE = /\.download\s*=/;
  const LINE_CLAMP_WITH_VPAD_RE =
    /className=(?:"[^"]*\bline-clamp-\d+\b[^"]*\b(?:p|py|pt|pb)-\S+[^"]*"|"[^"]*\b(?:p|py|pt|pb)-\S+[^"]*\bline-clamp-\d+\b[^"]*")/;

  it('matches real hardcoded slate/indigo classes without false-positiving translate-*', () => {
    assert.equal(FORBIDDEN_COLOR_RE.test('-translate-x-1/2 translate-y-0.5'), false);
    assert.equal(FORBIDDEN_COLOR_RE.test('bg-surface text-ink border-ink/10'), false);
    assert.equal(FORBIDDEN_COLOR_RE.test('bg-slate-900'), true);
    assert.equal(FORBIDDEN_COLOR_RE.test('hover:border-indigo-500'), true);
    assert.equal(FORBIDDEN_COLOR_RE.test('ring-slate-200/80'), true);
  });

  it('enforces zero forbidden colors, zero naked .download outside fileExport.ts, and zero line-clamp+padding', () => {
    const srcDir = path.resolve(process.cwd(), 'src');
    const files = collectSourceFiles(srcDir);
    const colorViolations: string[] = [];
    const opacityViolations: string[] = [];
    const downloadViolations: string[] = [];
    const lineClampViolations: string[] = [];

    for (const file of files) {
      const rel = path.relative(process.cwd(), file).replace(/\\/g, '/');
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (FORBIDDEN_COLOR_RE.test(line)) {
          colorViolations.push(`${rel}:${idx + 1}: ${line.trim()}`);
        }
        if (INVALID_OPACITY_RE.test(line)) {
          opacityViolations.push(`${rel}:${idx + 1}: ${line.trim()}`);
        }
        if (
          rel !== 'src/services/fileExport.ts' &&
          NAKED_DOWNLOAD_RE.test(line)
        ) {
          downloadViolations.push(`${rel}:${idx + 1}: ${line.trim()}`);
        }
        if (LINE_CLAMP_WITH_VPAD_RE.test(line)) {
          lineClampViolations.push(`${rel}:${idx + 1}: ${line.trim()}`);
        }
      });
    }

    assert.deepEqual(colorViolations, [], `Forbidden colors found:\n${colorViolations.join('\n')}`);
    assert.deepEqual(opacityViolations, [], `Invalid opacity found:\n${opacityViolations.join('\n')}`);
    assert.deepEqual(downloadViolations, [], `Naked .download found outside fileExport.ts:\n${downloadViolations.join('\n')}`);
    assert.deepEqual(lineClampViolations, [], `line-clamp stacked with vertical padding:\n${lineClampViolations.join('\n')}`);
  });
});
