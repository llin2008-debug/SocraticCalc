import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  onRequestGet as syncBlobGet,
  onRequestOptions as syncBlobOptions,
  onRequestPost as syncBlobPost
} from '../functions/api/sync/blob.ts';
import {
  onRequestGet as syncPullGet,
  onRequestOptions as syncPullOptions
} from '../functions/api/sync/pull.ts';
import {
  onRequestOptions as syncPushOptions,
  onRequestPost as syncPushPost
} from '../functions/api/sync/push.ts';
import type { ChatSession } from '../src/components/chat/chatStorage';
import { fetchAssetWithDedupe } from '../src/lib/db/assets.ts';
import { sanitizeSettingsForBackup } from '../src/lib/db/backup.ts';
import { resetDexieReadyForReload } from '../src/lib/db/migration.ts';
import {
  isLegacyDemoRecord,
  LEGACY_DEMO_CLEANUP_FLAG_KEY,
  runLegacyDemoDataCleanupOnce
} from '../src/lib/db/legacyDemoCleanup.ts';
import {
  loadAppSettings,
  SETTINGS_STORAGE_KEY
} from '../src/components/settings/settingsStorage.ts';
import { EXAM_DOCS_STORAGE_KEY } from '../src/lib/rag/examStorage.ts';
import { MISTAKES_STORAGE_KEY } from '../src/services/mistakeStorage.ts';
import {
  loadSyncDirtyQueue,
  loadSyncTombstones
} from '../src/lib/sync/syncStorage.ts';
import { mergeMultiStepContentParts } from '../src/lib/agent/agentRunner.ts';
import {
  clearPersonalAgentThread,
  loadPersonalAgentThread,
  savePersonalAgentThread
} from '../src/lib/db/studyPlanRepo.ts';
import { buildSocraticSystemPrompt } from '../src/lib/prompts/socratic.ts';
import {
  loadTutorGuidanceMode,
  saveTutorGuidanceMode
} from '../src/lib/prompts/tutorModeStorage.ts';
import { loadActiveExamLocksSync } from '../src/lib/coach/examLockGuard.ts';
import {
  assertNoForbiddenSecrets,
  buildSyncPairingFragment,
  decryptSyncBytes,
  decryptSyncPayload,
  deriveSyncCredentials,
  encryptSyncBytes,
  encryptSyncPayload,
  generateSyncSecret,
  parseSyncPairingFragment
} from '../src/lib/sync/crypto.ts';
import {
  compactDirtyQueue,
  isFreshDefaultCoachJournal,
  mergeCoachJournalRecord,
  mergeFlashcardRecord,
  mergeLwwRecord,
  mergeMistakeCoachMetaRecord,
  mergePersonalAgentMessagesRecord,
  mergeSessionRecord
} from '../src/lib/sync/mergeEngine.ts';
import { createInMemorySyncD1 } from '../src/lib/sync/mockSyncD1.ts';
import { MAX_SYNC_BLOB_CIPHERTEXT_BYTES } from '../src/lib/sync/serverShared.ts';
import {
  clearPairingHashFromUrl,
  detectPairingFromLocationHash
} from '../src/lib/sync/syncEngine.ts';
import { applyRemoteSyncRecord as applyRemoteFromSplitModule } from '../src/lib/sync/syncApplyRemote.ts';
import {
  applyRemoteSyncRecord,
  decomposeLocalBundleToSyncRecords,
  diffSnapshotsToDirtyEntries,
  loadUploadedAssetIds,
  saveUploadedAssetIds,
  syncCompositeKey
} from '../src/lib/sync/syncRepo.ts';
import {
  computeRecordFingerprint as fingerprintFromSplitModule,
  syncCompositeKey as compositeKeyFromSplitModule
} from '../src/lib/sync/syncStorage.ts';
import type { CoachJournalRecord, MistakeCoachMeta } from '../src/types/coach';
import type { FlashcardItem } from '../src/types/flashcard';
import type { PersonalAgentMessage } from '../src/types/personalAgent';
import type { AppSettings } from '../src/types/settings';

describe('E2EE sync Web Crypto engine', () => {
  it('derives deterministic credentials, round-trips compressed JSON & binary blobs, and rejects wrong keys or tampering', async () => {
    const secret = generateSyncSecret();
    assert.match(secret, /^[A-Z2-9]{4}(?:-[A-Z2-9]{4}){5}$/);

    // 同一口令（忽略连字符与大小写）双端派生出完全相同的 vaultId 与 authTokenHash
    const credsPc = await deriveSyncCredentials(secret, { iterations: 10_000 });
    const credsMobile = await deriveSyncCredentials(
      secret.toLowerCase().replace(/-/g, ' '),
      { iterations: 10_000 }
    );
    assert.equal(credsPc.vaultId, credsMobile.vaultId);
    assert.equal(credsPc.authToken, credsMobile.authToken);
    assert.equal(credsPc.authTokenHash, credsMobile.authTokenHash);

    const samplePayload = {
      title: '高等数学 §3.4 定积分分部递推',
      notes: '重复内容用于触发 gzip 压缩测试：'.repeat(30),
      score: 95
    };

    const envelope = await encryptSyncPayload(samplePayload, credsPc.encKey);
    assert.equal(envelope.alg, 'AES-GCM');
    assert.equal(envelope.enc, 'gzip');
    // 密文绝不含明文片段
    assert.ok(!envelope.ciphertext.includes('定积分'));

    // < 512 B 短记录自动跳过压缩（enc: 'raw'）
    const tinyEnvelope = await encryptSyncPayload({ ok: true, n: 1 }, credsPc.encKey);
    assert.equal(tinyEnvelope.enc, 'raw');
    assert.deepEqual(await decryptSyncPayload(tinyEnvelope, credsMobile.encKey), {
      ok: true,
      n: 1
    });

    const decrypted = await decryptSyncPayload<typeof samplePayload>(
      envelope,
      credsMobile.encKey
    );
    assert.deepEqual(decrypted, samplePayload);

    // 错误口令必须解密失败
    const wrongCreds = await deriveSyncCredentials(generateSyncSecret(), {
      iterations: 10_000
    });
    await assert.rejects(() => decryptSyncPayload(envelope, wrongCreds.encKey));

    // 篡改密文 1 个字符必须因 GCM AuthTag 校验失败
    const tampered = {
      ...envelope,
      ciphertext:
        (envelope.ciphertext[0] === 'A' ? 'B' : 'A') +
        envelope.ciphertext.slice(1)
    };
    await assert.rejects(() => decryptSyncPayload(tampered, credsMobile.encKey));

    // 二进制图片块加解密往返
    const fakeImg = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
    const blobEnv = await encryptSyncBytes(fakeImg, credsPc.encKey);
    const decodedImg = await decryptSyncBytes(blobEnv, credsMobile.encKey);
    assert.deepEqual(Array.from(decodedImg), Array.from(fakeImg));
  });

  it('blocks API keys and sync secrets from entering encrypted sync payloads', async () => {
    const creds = await deriveSyncCredentials(generateSyncSecret(), {
      iterations: 10_000
    });

    assert.throws(
      () => assertNoForbiddenSecrets({ settings: { apiKey: 'sk-live-secret' } }),
      /同步安全拦截/
    );
    assert.throws(
      () => assertNoForbiddenSecrets({ search: { tavilyApiKey: 'tvly-123' } }),
      /同步安全拦截/
    );
    await assert.rejects(
      () => encryptSyncPayload({ nested: { bochaApiKey: 'bk-secret' } }, creds.encKey),
      /同步安全拦截/
    );

    // 空字符串不误杀
    assert.doesNotThrow(() =>
      assertNoForbiddenSecrets({ settings: { apiKey: '' } })
    );
  });

  it('round-trips URL #sync= pairing fragment without leaking into query/path', () => {
    const secret = generateSyncSecret();
    const frag = buildSyncPairingFragment({
      secret,
      endpointBase: 'https://preview.socraticcalc.pages.dev/api/sync'
    });
    assert.ok(frag.startsWith('#sync='));

    const parsed = parseSyncPairingFragment(`https://socraticcalc.xyz/${frag}`);
    assert.ok(parsed);
    assert.equal(parsed.secret, secret.replace(/-/g, ''));
    assert.equal(
      parsed.endpointBase,
      'https://preview.socraticcalc.pages.dev/api/sync'
    );
  });
});

describe('Domain-partitioned conflict-free mergeEngine', () => {
  it('merges CoachJournal planBoxes and actual independently so PC plan refresh never wipes mobile check-ins', () => {
    const baseJournal: CoachJournalRecord = {
      date: '2026-12-28',
      weekdayLabel: '一',
      tier: 'B',
      bottleneckSnapshot: '旧瓶颈',
      planBoxes: [
        {
          id: '2026-12-28_box_1',
          index: 1,
          start: '19:00',
          end: '19:45',
          durationMinutes: 45,
          kind: 'advance',
          kindLabel: '推进',
          subjectId: 'calculus',
          subjectName: '高数',
          title: '盒1 · 推进',
          location: '高数 §3.4（游标 0）',
          starter: 's',
          body: 'b',
          criteria: 'c',
          stuckRule: 'r'
        }
      ],
      elasticSlots: [],
      planUpdatedAt: '2026-12-27T21:30:00.000Z',
      actual: {
        boxResults: [{ boxId: '2026-12-28_box_1', status: 'pending' }],
        diagnostics: [{ index: 1, score: null, maxScore: 10, mode: 'not_done' }],
        stuckPoint: '',
        submitted: false,
        updatedAt: '2026-12-27T21:30:00.000Z'
      },
      updatedAt: '2026-12-27T21:30:00.000Z'
    };

    // 手机端更新了 actual（盒1完成 + 卡点），planUpdatedAt 仍是旧的
    const mobileLocal: CoachJournalRecord = {
      ...baseJournal,
      actual: {
        ...baseJournal.actual,
        submitted: true,
        stuckPoint: '分部积分选 u 绕远',
        boxResults: [{ boxId: '2026-12-28_box_1', status: 'done' }],
        updatedAt: '2026-12-28T20:10:00.000Z'
      },
      updatedAt: '2026-12-28T20:10:00.000Z'
    };

    // PC 端刷新了 planBoxes（游标推进到 3），但 actual 还是空的
    const pcRemote: CoachJournalRecord = {
      ...baseJournal,
      bottleneckSnapshot: '新瓶颈',
      planBoxes: [
        {
          ...baseJournal.planBoxes[0],
          location: '高数 §3.4（游标 3）'
        }
      ],
      planUpdatedAt: '2026-12-28T18:00:00.000Z',
      updatedAt: '2026-12-28T18:00:00.000Z'
    };

    const res = mergeCoachJournalRecord(
      { value: mobileLocal, updatedAt: mobileLocal.updatedAt, deleted: false },
      { value: pcRemote, updatedAt: pcRemote.updatedAt, deleted: false }
    );

    assert.equal(res.winner, 'merged');
    assert.equal(res.needsPushBack, true);
    assert.ok(res.value);
    assert.equal(res.value.planBoxes[0].location, '高数 §3.4（游标 3）');
    assert.equal(res.value.actual.submitted, true);
    assert.equal(res.value.actual.boxResults[0].status, 'done');
    assert.equal(res.value.actual.stuckPoint, '分部积分选 u 绕远');
  });

  it('merges CoachJournal diagnosticPrompt independently and marks journal as non-fresh', () => {
    const baseJournal: CoachJournalRecord = {
      date: '2026-12-29',
      weekdayLabel: '二',
      tier: 'B',
      bottleneckSnapshot: '',
      planBoxes: [],
      elasticSlots: [],
      planUpdatedAt: '2026-12-28T20:00:00.000Z',
      actual: {
        boxResults: [],
        diagnostics: [{ index: 1, score: null, maxScore: 10, mode: 'not_done' }],
        stuckPoint: '',
        submitted: false,
        updatedAt: '2026-12-28T20:00:00.000Z'
      },
      updatedAt: '2026-12-28T20:00:00.000Z'
    };

    const withPromptLocal: CoachJournalRecord = {
      ...baseJournal,
      diagnosticPrompt: {
        messageId: 'pa_a_2',
        rawText: '【2026-12-29计划】\n新诊断',
        createdAt: '2026-12-28T22:00:00.000Z'
      },
      updatedAt: '2026-12-28T22:00:00.000Z'
    };
    const withNewerActualRemote: CoachJournalRecord = {
      ...baseJournal,
      diagnosticPrompt: {
        messageId: 'pa_a_1',
        rawText: '【2026-12-29计划】\n旧诊断',
        createdAt: '2026-12-28T21:00:00.000Z'
      },
      actual: {
        ...baseJournal.actual,
        diagnostics: [{ index: 1, score: 10, maxScore: 10, mode: 'independent' }],
        updatedAt: '2026-12-29T10:00:00.000Z'
      },
      updatedAt: '2026-12-29T10:00:00.000Z'
    };

    assert.equal(isFreshDefaultCoachJournal(baseJournal), true);
    assert.equal(isFreshDefaultCoachJournal(withPromptLocal), false);

    const res = mergeCoachJournalRecord(
      { value: withPromptLocal, updatedAt: withPromptLocal.updatedAt, deleted: false },
      {
        value: withNewerActualRemote,
        updatedAt: withNewerActualRemote.updatedAt,
        deleted: false
      }
    );
    assert.equal(res.winner, 'merged');
    assert.equal(res.needsPushBack, true);
    assert.equal(res.value?.diagnosticPrompt?.messageId, 'pa_a_2');
    assert.equal(res.value?.actual.diagnostics[0].score, 10);
  });

  it('protects MistakeCoachMeta independentPasses monotonically and merges Flashcard SM-2 by lastReviewedAt', () => {
    const localMeta: MistakeCoachMeta = {
      mistakeId: 'm1',
      code: 'E020',
      title: '谱分解',
      kind: 'efficiency',
      errType: '步骤',
      dueDate: '2026-12-22',
      confirmed: true,
      scheduleDone: true,
      independentPasses: 2,
      examPriority: 10,
      lastAttemptDate: '2026-12-25',
      lastAttemptMode: 'independent',
      updatedAt: '2026-12-25T10:00:00.000Z'
    };
    const remoteMeta: MistakeCoachMeta = {
      ...localMeta,
      triggerSignal: '实对称阵出现零特征值立刻谱分解',
      independentPasses: 1, // 离线旧端仅编辑了起手信号文本
      lastAttemptDate: '2026-12-22',
      updatedAt: '2026-12-26T08:00:00.000Z'
    };

    const metaRes = mergeMistakeCoachMetaRecord(
      { value: localMeta, updatedAt: localMeta.updatedAt, deleted: false },
      { value: remoteMeta, updatedAt: remoteMeta.updatedAt, deleted: false }
    );
    assert.equal(metaRes.winner, 'merged');
    assert.equal(metaRes.value?.independentPasses, 2);
    assert.equal(metaRes.value?.triggerSignal, '实对称阵出现零特征值立刻谱分解');

    const localCard: FlashcardItem = {
      id: 'fc-1',
      deck: '线代',
      subject: 'linalg',
      front: '旧正面',
      back: '背面',
      tags: [],
      intervalDays: 15,
      repetitions: 3,
      easeFactor: 2.6,
      dueAt: '2027-01-10T00:00:00.000Z',
      lastReviewedAt: '2026-12-26T20:00:00.000Z',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-26T20:00:00.000Z'
    };
    const remoteCard: FlashcardItem = {
      ...localCard,
      front: '润色后的正面',
      intervalDays: 7,
      repetitions: 2,
      lastReviewedAt: '2026-12-20T00:00:00.000Z',
      updatedAt: '2026-12-27T09:00:00.000Z'
    };

    const cardRes = mergeFlashcardRecord(
      { value: localCard, updatedAt: localCard.updatedAt, deleted: false },
      { value: remoteCard, updatedAt: remoteCard.updatedAt, deleted: false }
    );
    assert.equal(cardRes.winner, 'merged');
    assert.equal(cardRes.value?.front, '润色后的正面');
    assert.equal(cardRes.value?.intervalDays, 15);
    assert.equal(cardRes.value?.repetitions, 3);
  });

  it('unions ChatSession messages by id, honors deletion tombstones, and compacts dirty queues', () => {
    const localSession: ChatSession = {
      id: 's1',
      title: '分部积分求助',
      subject: 'calculus',
      createdAt: '2026-12-27T10:00:00.000Z',
      updatedAt: '2026-12-27T11:00:00.000Z',
      messages: [
        { id: 'm1', role: 'user', text: '第一问', createdAt: '2026-12-27T10:00:00.000Z' },
        { id: 'm2', role: 'assistant', text: '提示一', createdAt: '2026-12-27T10:01:00.000Z' },
        { id: 'm3', role: 'user', text: '手机追问', createdAt: '2026-12-27T11:00:00.000Z' }
      ]
    };
    const remoteSession: ChatSession = {
      ...localSession,
      title: '分部积分求助（PC已重命名）',
      archived: true,
      updatedAt: '2026-12-27T11:05:00.000Z',
      messages: [
        localSession.messages[0],
        localSession.messages[1],
        { id: 'm4', role: 'assistant', text: 'PC补充结论', createdAt: '2026-12-27T11:02:00.000Z' }
      ]
    };

    const sessRes = mergeSessionRecord(
      { value: localSession, updatedAt: localSession.updatedAt, deleted: false },
      { value: remoteSession, updatedAt: remoteSession.updatedAt, deleted: false }
    );
    assert.equal(sessRes.winner, 'merged');
    assert.equal(sessRes.value?.title, '分部积分求助（PC已重命名）');
    assert.equal(sessRes.value?.archived, true);
    assert.deepEqual(
      sessRes.value?.messages.map((m) => m.id),
      ['m1', 'm2', 'm3', 'm4']
    );

    // 软删除墓碑保护：远端更新时间戳的删除墓碑必须击败本地旧记录
    const tombstoneRes = mergeLwwRecord(
      { value: { id: 'x' }, updatedAt: '2026-12-26T00:00:00.000Z', deleted: false },
      { value: null, updatedAt: '2026-12-27T00:00:00.000Z', deleted: true }
    );
    assert.equal(tombstoneRes.deleted, true);
    assert.equal(tombstoneRes.value, null);

    // 脏队列压实去重
    const compacted = compactDirtyQueue([
      { domain: 'mistake', recordId: 'm1', deleted: false, updatedAt: '2026-12-27T10:00:00.000Z' },
      { domain: 'mistake', recordId: 'm1', deleted: true, updatedAt: '2026-12-27T10:05:00.000Z' },
      { domain: 'session', recordId: 's1', deleted: false, updatedAt: '2026-12-27T10:01:00.000Z' }
    ]);
    assert.equal(compacted.length, 2);
    assert.equal(compacted.find((e) => e.recordId === 'm1')?.deleted, true);
  });
});

describe('Cloudflare D1 Sync API (atomic seq, pagination, blob limit, CORS, 503) & fine-grained repo mapping', () => {
  it('allocates atomic non-overlapping seq under concurrent pushes and paginates pull incrementally', async () => {
    const db = createInMemorySyncD1();
    const creds = await deriveSyncCredentials(generateSyncSecret(), {
      iterations: 10_000
    });

    const makeItems = async (prefix: string, count: number) => {
      const items = [];
      for (let i = 1; i <= count; i += 1) {
        const envelope = await encryptSyncPayload(
          { id: `${prefix}-${i}`, text: `record ${prefix}-${i}` },
          creds.encKey
        );
        items.push({
          domain: 'mistake',
          recordId: `${prefix}-${i}`,
          updatedAt: `2026-12-27T12:00:0${i}.000Z`,
          deleted: false,
          envelope
        });
      }
      return items;
    };

    const [pcItems, mobileItems] = await Promise.all([
      makeItems('pc', 3),
      makeItems('mob', 4)
    ]);

    const mkPushReq = (items: unknown[], deviceId: string) =>
      new Request('https://socraticcalc.xyz/api/sync/push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'capacitor://localhost',
          'X-Sync-Vault': creds.vaultId,
          'X-Sync-Auth': creds.authToken
        },
        body: JSON.stringify({
          vaultId: creds.vaultId,
          deviceId,
          items
        })
      });

    // 模拟 PC 与手机同时并发推送
    const [pcRes, mobRes] = await Promise.all([
      syncPushPost({ request: mkPushReq(pcItems, 'dev-pc'), env: { SYNC_DB: db } }),
      syncPushPost({ request: mkPushReq(mobileItems, 'dev-mob'), env: { SYNC_DB: db } })
    ]);

    assert.equal(pcRes.status, 200);
    assert.equal(mobRes.status, 200);
    assert.equal(pcRes.headers.get('access-control-allow-origin'), 'capacitor://localhost');
    assert.equal(db.getVaultSeq(creds.vaultId), 7);

    // 分页拉取（每页 3 条），校验 seq 严格 1..7 连续无跳号、无撞号
    const pulledSeqs: number[] = [];
    const pulledIds: string[] = [];
    let since = 0;
    let hasMore = true;
    while (hasMore) {
      const pullRes = await syncPullGet({
        request: new Request(
          `https://socraticcalc.xyz/api/sync/pull?vaultId=${creds.vaultId}&since=${since}&limit=3`,
          {
            method: 'GET',
            headers: {
              Origin: 'https://localhost',
              'X-Sync-Vault': creds.vaultId,
              'X-Sync-Auth': creds.authToken
            }
          }
        ),
        env: { SYNC_DB: db }
      });
      assert.equal(pullRes.status, 200);
      assert.equal(pullRes.headers.get('access-control-allow-origin'), 'https://localhost');
      const data = (await pullRes.json()) as {
        ok: boolean;
        hasMore: boolean;
        records: Array<{ seq: number; recordId: string }>;
      };
      for (const r of data.records) {
        pulledSeqs.push(r.seq);
        pulledIds.push(r.recordId);
        since = r.seq;
      }
      hasMore = data.hasMore;
    }

    assert.deepEqual(pulledSeqs, [1, 2, 3, 4, 5, 6, 7]);
    assert.equal(new Set(pulledIds).size, 7);

    // 错误口令鉴权必须被拒绝 401
    const wrongCreds = await deriveSyncCredentials(generateSyncSecret(), {
      iterations: 10_000
    });
    const badAuthRes = await syncPullGet({
      request: new Request(
        `https://socraticcalc.xyz/api/sync/pull?vaultId=${creds.vaultId}&since=0`,
        {
          method: 'GET',
          headers: {
            'X-Sync-Vault': creds.vaultId,
            'X-Sync-Auth': wrongCreds.authToken
          }
        }
      ),
      env: { SYNC_DB: db }
    });
    assert.equal(badAuthRes.status, 401);
  });

  it('rejects oversized blobs (> 2 MB) with 413, degrades cleanly to 503 when D1 is unbound, and supports Capacitor CORS preflight', async () => {
    const db = createInMemorySyncD1();
    const creds = await deriveSyncCredentials(generateSyncSecret(), {
      iterations: 10_000
    });

    // 未绑定 D1 → 优雅返回 503 SYNC_DB_UNBOUND
    const unboundRes = await syncPullGet({
      request: new Request('https://socraticcalc.xyz/api/sync/pull?vaultId=abc&since=0'),
      env: {}
    });
    assert.equal(unboundRes.status, 503);
    const unboundBody = (await unboundRes.json()) as { code?: string };
    assert.equal(unboundBody.code, 'SYNC_DB_UNBOUND');

    // Capacitor OPTIONS 预检放行
    for (const optFn of [syncPushOptions, syncPullOptions, syncBlobOptions]) {
      const optRes = optFn({
        request: new Request('https://socraticcalc.xyz/api/sync/push', {
          method: 'OPTIONS',
          headers: { Origin: 'capacitor://localhost' }
        })
      });
      assert.equal(optRes.status, 204);
      assert.equal(optRes.headers.get('access-control-allow-origin'), 'capacitor://localhost');
    }

    // 超 2 MB 大块密文拦截 413
    const hugeRes = await syncBlobPost({
      request: new Request('https://socraticcalc.xyz/api/sync/blob', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Sync-Vault': creds.vaultId,
          'X-Sync-Auth': creds.authToken
        },
        body: JSON.stringify({
          vaultId: creds.vaultId,
          assetId: 'pdf-giant',
          sizeBytes: 3_000_000,
          envelope: {
            v: 1,
            alg: 'AES-GCM',
            enc: 'raw',
            iv: 'AAAAAAAAAAAAAAAA',
            ciphertext: 'A'.repeat(MAX_SYNC_BLOB_CIPHERTEXT_BYTES + 16)
          }
        })
      }),
      env: { SYNC_DB: db }
    });
    assert.equal(hugeRes.status, 413);

    // 合法压缩题图密文上传并按需读取还原
    const imgBytes = new Uint8Array([255, 216, 255, 224, 1, 2, 3, 4, 5]);
    const imgEnv = await encryptSyncBytes(imgBytes, creds.encKey);
    const putBlobRes = await syncBlobPost({
      request: new Request('https://socraticcalc.xyz/api/sync/blob', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Sync-Vault': creds.vaultId,
          'X-Sync-Auth': creds.authToken
        },
        body: JSON.stringify({
          vaultId: creds.vaultId,
          assetId: 'asset-img-1',
          sizeBytes: imgBytes.byteLength,
          envelope: imgEnv
        })
      }),
      env: { SYNC_DB: db }
    });
    assert.equal(putBlobRes.status, 200);

    const getBlobRes = await syncBlobGet({
      request: new Request(
        `https://socraticcalc.xyz/api/sync/blob?vaultId=${creds.vaultId}&assetId=asset-img-1`,
        {
          method: 'GET',
          headers: {
            'X-Sync-Vault': creds.vaultId,
            'X-Sync-Auth': creds.authToken
          }
        }
      ),
      env: { SYNC_DB: db }
    });
    assert.equal(getBlobRes.status, 200);
    const blobJson = (await getBlobRes.json()) as {
      ok: boolean;
      envelope: typeof imgEnv;
    };
    const decoded = await decryptSyncBytes(blobJson.envelope, creds.encKey);
    assert.deepEqual(Array.from(decoded), Array.from(imgBytes));
  });

  it('decomposes local records into fine-grained (domain, recordId) items, strips API keys & inline asset base64, and clears URL #sync= hash', async () => {
    const rawSettings: AppSettings = {
      modelConfig: {
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-top-secret-must-never-sync',
        model: 'gpt-4o-mini',
        demoMode: false
      },
      toneConfig: { preset: 'strict', customNote: '' },
      enableRag: true
    };

    const records = decomposeLocalBundleToSyncRecords({
      sessions: [
        {
          id: 'sess-1',
          title: '定积分',
          subject: 'calculus',
          createdAt: '2026-12-27T10:00:00.000Z',
          updatedAt: '2026-12-27T10:10:00.000Z',
          messages: [
            {
              id: 'm1',
              role: 'user',
              text: '看图',
              assetId: 'asset-1',
              imageDataUrl: 'data:image/jpeg;base64,HUGE_INLINE_SHOULD_STRIP',
              createdAt: '2026-12-27T10:00:00.000Z'
            }
          ]
        }
      ],
      mistakes: [],
      flashcards: [
        {
          id: 'fc-1',
          deck: '高数',
          subject: 'calculus',
          front: 'Q',
          back: 'A',
          tags: [],
          intervalDays: 3,
          repetitions: 1,
          easeFactor: 2.5,
          dueAt: '2026-12-30T00:00:00.000Z',
          createdAt: '2026-12-27T00:00:00.000Z',
          updatedAt: '2026-12-27T00:00:00.000Z'
        }
      ],
      memories: [],
      ragDocs: [],
      declarativePlugins: [],
      studyGuides: [],
      deadlines: [
        {
          id: 'ddl-1',
          title: '线代期末',
          dueDate: '2027-01-11',
          priority: 'high',
          createdAt: '2026-12-27T00:00:00.000Z',
          updatedAt: '2026-12-27T00:00:00.000Z'
        }
      ],
      todos: [
        {
          id: 'todo-1',
          date: '2026-12-28',
          title: '回炉 E021',
          completed: false,
          createdAt: '2026-12-27T00:00:00.000Z',
          updatedAt: '2026-12-27T00:00:00.000Z'
        }
      ],
      coachStateRows: [
        { key: 'state_v1', value: { tier: { current: 'B' } }, updatedAt: '2026-12-27T00:00:00.000Z' }
      ],
      coachJournals: [
        {
          date: '2026-12-28',
          weekdayLabel: '一',
          tier: 'B',
          bottleneckSnapshot: '高数',
          planBoxes: [],
          elasticSlots: [],
          planUpdatedAt: '2026-12-27T21:30:00.000Z',
          actual: {
            boxResults: [],
            diagnostics: [],
            stuckPoint: '',
            submitted: false,
            updatedAt: '2026-12-27T21:30:00.000Z'
          },
          updatedAt: '2026-12-27T21:30:00.000Z'
        }
      ],
      mistakeCoachMetas: [
        {
          mistakeId: 'm-e012',
          code: 'E012',
          title: '导数定义',
          kind: 'error',
          errType: '概念',
          dueDate: '2026-12-28',
          confirmed: true,
          scheduleDone: false,
          independentPasses: 0,
          examPriority: 15,
          updatedAt: '2026-12-27T00:00:00.000Z'
        }
      ],
      personalAgentProfile: {
        name: 'agent',
        badge: '✦',
        userTitle: '',
        style: 'strict',
        personaPrompt: 'strict',
        customHabits: '',
        ddlAlertDays: 5,
        dailyBriefingEnabled: true,
        browserNotifyEnabled: false
      },
      appearance: {
        themeId: 'parchment-light',
        customColors: {},
        proseFontSize: 16,
        proseFontWeight: 400,
        katexScale: 1,
        fontFamily: 'serif',
        activeGemId: 'builtin-gem-socratic',
        flashcardPluginEnabled: true,
        memoryInjectionEnabled: true,
        sidebarCollapsed: false
      },
      subjects: [],
      sanitizedSettings: sanitizeSettingsForBackup(rawSettings)
    });

    const keys = new Set(records.map((r) => syncCompositeKey(r.domain, r.recordId)));
    assert.ok(keys.has('coach_journal:2026-12-28'));
    assert.ok(keys.has('mistake_meta:m-e012'));
    assert.ok(keys.has('flashcard:fc-1'));
    assert.ok(keys.has('session:sess-1'));
    assert.ok(keys.has('study_plan:deadline:ddl-1'));
    assert.ok(keys.has('study_plan:todo:todo-1'));

    // 验证会话内联大 Base64 已被剥离（因已绑定 assetId）
    const sessRec = records.find((r) => r.domain === 'session')!;
    const sessVal = sessRec.value as ChatSession;
    assert.equal('imageDataUrl' in sessVal.messages[0], false);

    // 验证所有拆分记录均严格通过 API Key 防泄漏校验
    for (const r of records) {
      assert.doesNotThrow(() => assertNoForbiddenSecrets(r.value));
      assert.ok(!JSON.stringify(r.value).includes('sk-top-secret-must-never-sync'));
    }

    // 删除检测：把 fc-1 从 current 移除后应自动生成 deleted: true 墓碑
    const known = Object.fromEntries(
      records.map((r) => [
        syncCompositeKey(r.domain, r.recordId),
        { updatedAt: r.updatedAt, fingerprint: r.fingerprint }
      ])
    );
    const dirtyAfterDelete = diffSnapshotsToDirtyEntries({
      current: records.filter((r) => r.recordId !== 'fc-1'),
      known,
      existingDirty: []
    });
    assert.ok(
      dirtyAfterDelete.some(
        (d) => d.domain === 'flashcard' && d.recordId === 'fc-1' && d.deleted === true
      )
    );

    // URL #sync=... 解析并立刻调用 history.replaceState 清除 hash
    const secret = generateSyncSecret();
    const hash = buildSyncPairingFragment({ secret });
    const parsed = detectPairingFromLocationHash(hash);
    assert.ok(parsed);
    assert.equal(parsed.secret, secret.replace(/-/g, ''));

    let replacedUrl = '';
    const mockWin = {
      location: {
        pathname: '/app',
        search: '?tab=home',
        hash
      } as Location,
      history: {
        replaceState: (_data: unknown, _unused: string, url?: string | URL | null) => {
          replacedUrl = String(url ?? '');
        }
      } as History
    };
    assert.equal(clearPairingHashFromUrl(mockWin), true);
    assert.equal(replacedUrl, '/app?tab=home');
  });

  it('deduplicates concurrent asset lazy fetches and clears key in finally on failure so offline recovery retries cleanly', async () => {
    const map = new Map();
    let calls = 0;

    // 1. 并发请求同一 assetId 只触发一次 fetcher
    const fakeBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    const [r1, r2] = await Promise.all([
      fetchAssetWithDedupe(
        'asset-concurrent',
        async () => {
          calls += 1;
          await new Promise((r) => setTimeout(r, 15));
          return {
            id: 'asset-concurrent',
            mimeType: 'image/png',
            size: 3,
            blob: fakeBlob,
            createdAt: '2026-12-27T00:00:00.000Z'
          };
        },
        map
      ),
      fetchAssetWithDedupe(
        'asset-concurrent',
        async () => {
          calls += 1;
          return undefined;
        },
        map
      )
    ]);
    assert.equal(calls, 1);
    assert.equal(r1?.id, 'asset-concurrent');
    assert.equal(r2?.id, 'asset-concurrent');
    assert.equal(map.size, 0);

    // 2. 离线/网络抛错时绝不缓存失败 Promise，恢复联网后再次拉取可成功
    let retryCalls = 0;
    const failed = await fetchAssetWithDedupe(
      'asset-retry',
      async () => {
        retryCalls += 1;
        throw new Error('Offline network error');
      },
      map
    );
    assert.equal(failed, undefined);
    assert.equal(map.size, 0);

    const recovered = await fetchAssetWithDedupe(
      'asset-retry',
      async () => {
        retryCalls += 1;
        return {
          id: 'asset-retry',
          mimeType: 'image/jpeg',
          size: 3,
          blob: fakeBlob,
          createdAt: '2026-12-27T00:00:00.000Z'
        };
      },
      map
    );
    assert.equal(retryCalls, 2);
    assert.equal(recovered?.id, 'asset-retry');
    assert.equal(map.size, 0);
  });

  it('merges coach_thread messages by id, protects fresh-device initial pairing, refreshes exam_locks mirror & persists uploaded assets', async () => {
    const store = new Map<string, string>();
    const prevWin = (globalThis as Record<string, unknown>).window;
    (globalThis as Record<string, unknown>).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, String(v)),
        removeItem: (k: string) => store.delete(k),
        clear: () => store.clear(),
        key: (i: number) => Array.from(store.keys())[i] ?? null,
        get length() {
          return store.size;
        }
      }
    };
    resetDexieReadyForReload();

    try {
      // 1. 周教练线程消息按 id 去重并集合并
      const localMsgs: PersonalAgentMessage[] = [
        {
          id: 'c1',
          role: 'user',
          text: '周一晚间汇报',
          createdAt: '2026-12-28T21:30:00.000Z'
        }
      ];
      const remoteMsgs: PersonalAgentMessage[] = [
        {
          id: 'c1',
          role: 'user',
          text: '周一晚间汇报',
          createdAt: '2026-12-28T21:30:00.000Z'
        },
        {
          id: 'c2',
          role: 'assistant',
          text: '【2026-12-29计划】',
          createdAt: '2026-12-28T21:31:00.000Z'
        }
      ];
      const mergedThread = mergePersonalAgentMessagesRecord(
        { value: localMsgs, updatedAt: '2026-12-28T21:30:00.000Z', deleted: false },
        { value: remoteMsgs, updatedAt: '2026-12-28T21:31:00.000Z', deleted: false }
      );
      assert.equal(mergedThread.winner, 'remote');
      assert.equal(mergedThread.value?.length, 2);

      // 2. 新设备首次配对防反冲：本机刚自动生成的空今日 Journal 时间戳虽更新，但 preferRemoteIfFreshLocal 采纳远端电脑数据
      const freshLocalEmptyJournal: CoachJournalRecord = {
        date: '2026-12-28',
        weekdayLabel: '一',
        tier: 'B',
        bottleneckSnapshot: '',
        planBoxes: [],
        elasticSlots: [],
        planUpdatedAt: '2026-12-28T22:00:00.000Z',
        actual: {
          boxResults: [],
          diagnostics: [],
          stuckPoint: '',
          submitted: false,
          updatedAt: '2026-12-28T22:00:00.000Z'
        },
        updatedAt: '2026-12-28T22:00:00.000Z'
      };
      assert.equal(isFreshDefaultCoachJournal(freshLocalEmptyJournal), true);
      store.set(
        'socraticcalc_coach_journals_v1',
        JSON.stringify({ '2026-12-28': freshLocalEmptyJournal })
      );

      const pcRemoteJournal: CoachJournalRecord = {
        ...freshLocalEmptyJournal,
        planUpdatedAt: '2026-12-28T08:00:00.000Z',
        actual: {
          boxResults: [{ boxId: 'b1', status: 'done' }],
          diagnostics: [{ index: 1, score: 9, maxScore: 10, mode: 'independent' }],
          stuckPoint: '分部积分符号',
          submitted: true,
          updatedAt: '2026-12-28T21:00:00.000Z'
        },
        updatedAt: '2026-12-28T21:00:00.000Z'
      };

      const journalRes = await applyRemoteSyncRecord({
        domain: 'coach_journal',
        recordId: '2026-12-28',
        updatedAt: pcRemoteJournal.updatedAt,
        deleted: false,
        value: pcRemoteJournal,
        tombstones: {},
        preferRemoteIfFreshLocal: true
      });
      assert.equal(journalRes.changedLocal, true);
      assert.equal(journalRes.needsPushBack, false);
      const lsJournals = JSON.parse(
        store.get('socraticcalc_coach_journals_v1') || '{}'
      ) as Record<string, CoachJournalRecord>;
      assert.equal(lsJournals['2026-12-28'].actual.stuckPoint, '分部积分符号');

      // 3. 远端同步 exam_locks_v1 后立刻刷新 localStorage 镜像，loadActiveExamLocksSync 立即可见
      const lockRes = await applyRemoteSyncRecord({
        domain: 'coach_state',
        recordId: 'exam_locks_v1',
        updatedAt: '2026-12-28T10:00:00.000Z',
        deleted: false,
        value: [
          {
            id: 'lk-sync',
            targetType: 'keyword',
            targetId: '16-17-2',
            label: '16-17-2 跨端同步锁',
            locked: true,
            updatedAt: '2026-12-28T10:00:00.000Z'
          }
        ],
        tombstones: {},
        preferRemoteIfFreshLocal: true
      });
      assert.equal(lockRes.changedLocal, true);
      const activeSyncLocks = loadActiveExamLocksSync('2026-12-28');
      assert.equal(activeSyncLocks.length, 1);
      assert.equal(activeSyncLocks[0].targetId, '16-17-2');

      // 4. 已上传图片 assetId 清单持久化去重
      await saveUploadedAssetIds(new Set(['asset_a', 'asset_b']));
      const loadedIds = await loadUploadedAssetIds();
      assert.equal(loadedIds.has('asset_a'), true);
      assert.equal(loadedIds.has('asset_b'), true);

      // 5. 按需动态 import('uqr') 生成带标准 4 格静区（border: 4）的配对二维码矩阵
      const { encode } = await import('uqr');
      const qr = encode('https://socraticcalc.xyz/#sync=v1&s=ABCD2345', {
        ecc: 'M',
        border: 4
      });
      assert.ok(qr.size >= 29);
      for (let i = 0; i < 4; i += 1) {
        assert.equal(
          qr.data[i].every((cell) => cell === false),
          true
        );
        assert.equal(
          qr.data[qr.size - 1 - i].every((cell) => cell === false),
          true
        );
      }

      // 6. P2-B 模块化拆分向后兼容校验：syncRepo 统一 re-export 与子模块引用完全一致
      assert.equal(applyRemoteSyncRecord, applyRemoteFromSplitModule);
      assert.equal(syncCompositeKey, compositeKeyFromSplitModule);
      assert.equal(
        fingerprintFromSplitModule({ a: 1 }),
        fingerprintFromSplitModule({ a: 1 })
      );
      const threadApplyRes = await applyRemoteFromSplitModule({
        domain: 'coach_thread',
        recordId: 'week:W52',
        updatedAt: '2026-12-28T21:35:00.000Z',
        deleted: false,
        value: { weekCode: 'W52', messages: remoteMsgs },
        tombstones: {},
        preferRemoteIfFreshLocal: true
      });
      assert.equal(threadApplyRes.changedLocal, true);
      const lsThreads = JSON.parse(
        store.get('socraticcalc_coach_week_thread_msgs_v1') || '{}'
      ) as Record<string, PersonalAgentMessage[]>;
      assert.equal(lsThreads.W52?.length, 2);
    } finally {
      (globalThis as Record<string, unknown>).window = prevWin;
      resetDexieReadyForReload();
    }
  });

  it('preserves multi-step tool output, syncs general PersonalAgent thread with clearedAt anti-resurrection, and supports 3-tier tutor guidance modes', async () => {
    // 1. 多步工具调用正文拼接不吞字、重复末尾段自动去重
    assert.equal(
      mergeMultiStepContentParts(
        ['我先帮你查一下今日日程和到期回炉。'],
        '已经查好了，今天还有 2 个学习盒未完成。'
      ),
      '我先帮你查一下今日日程和到期回炉。\n\n已经查好了，今天还有 2 个学习盒未完成。'
    );
    assert.equal(
      mergeMultiStepContentParts(['相同段落'], '相同段落'),
      '相同段落'
    );
    assert.equal(
      mergeMultiStepContentParts(['工具前输出', ''], ''),
      '工具前输出'
    );

    // 2. 解题辅导模式三档 Prompt 校验（balanced / direct / strict）
    const balancedPrompt = buildSocraticSystemPrompt({
      subject: 'calculus',
      tutorMode: 'balanced',
      agentToolsActive: true
    });
    assert.match(balancedPrompt, /温和引导/);
    assert.match(balancedPrompt, /自适应步长/);

    const directPrompt = buildSocraticSystemPrompt({
      subject: 'linalg',
      tutorMode: 'direct',
      agentToolsActive: true
    });
    assert.match(directPrompt, /直接详解/);
    assert.match(directPrompt, /直给完整推导与最终答案/);

    const strictDefaultPrompt = buildSocraticSystemPrompt({
      subject: 'calculus'
    });
    assert.match(strictDefaultPrompt, /绝对防剧透/);

    // 3. 日常 PersonalAgent 对话跨端同步 + clearedAt 防清空复活 + tutor_mode 跨端同步
    const store = new Map<string, string>();
    const prevWin = (globalThis as Record<string, unknown>).window;
    (globalThis as Record<string, unknown>).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, String(v)),
        removeItem: (k: string) => store.delete(k),
        clear: () => store.clear(),
        key: (i: number) => Array.from(store.keys())[i] ?? null,
        get length() {
          return store.size;
        }
      },
      dispatchEvent: () => true
    };
    resetDexieReadyForReload();

    try {
      const m1: PersonalAgentMessage = {
        id: 'pa_1',
        role: 'user',
        text: 'PC 端提问',
        createdAt: '2026-12-20T08:00:00.000Z'
      };
      await savePersonalAgentThread([m1]);

      // 合并远端手机新增消息
      const m2: PersonalAgentMessage = {
        id: 'pa_2',
        role: 'assistant',
        text: '手机端回复',
        createdAt: '2026-12-20T08:05:00.000Z'
      };
      const mergedRes = await applyRemoteSyncRecord({
        domain: 'coach_thread',
        recordId: 'general_thread',
        updatedAt: '2026-12-20T08:05:00.000Z',
        deleted: false,
        value: { messages: [m1, m2] },
        tombstones: {}
      });
      assert.equal(mergedRes.changedLocal, true);
      const afterMerge = await loadPersonalAgentThread();
      assert.equal(afterMerge.length, 2);

      // 本地清空后记录 clearedAt，再次拉取含旧消息的远端快照不得让旧消息复活，但晚于 clearedAt 的新消息应保留
      await clearPersonalAgentThread();
      const clearedList = await loadPersonalAgentThread();
      assert.equal(clearedList.length, 0);

      const futureMsg: PersonalAgentMessage = {
        id: 'pa_3',
        role: 'user',
        text: '清空后新发的消息',
        createdAt: '2099-01-01T00:00:00.000Z'
      };
      await applyRemoteSyncRecord({
        domain: 'coach_thread',
        recordId: 'general_thread',
        updatedAt: '2099-01-01T00:00:00.000Z',
        deleted: false,
        value: { messages: [m1, m2, futureMsg] },
        tombstones: {}
      });
      const afterAntiResurrect = await loadPersonalAgentThread();
      assert.deepEqual(
        afterAntiResurrect.map((m) => m.id),
        ['pa_3']
      );

      // tutor_mode 跨端同步落盘
      saveTutorGuidanceMode('balanced');
      assert.equal(loadTutorGuidanceMode(), 'balanced');
      const modeSyncRes = await applyRemoteSyncRecord({
        domain: 'profile',
        recordId: 'tutor_mode',
        updatedAt: '2026-12-28T09:00:00.000Z',
        deleted: false,
        value: { mode: 'direct' },
        tombstones: {}
      });
      assert.equal(modeSyncRes.changedLocal, true);
      assert.equal(loadTutorGuidanceMode(), 'direct');
    } finally {
      (globalThis as Record<string, unknown>).window = prevWin;
      resetDexieReadyForReload();
    }
  });

  it('cleans exact legacy demo/preset IDs once with sync tombstones and blocks remote resurrection', async () => {
    assert.equal(isLegacyDemoRecord('rag_doc', 'preset_calculus_final_v1'), true);
    assert.equal(isLegacyDemoRecord('rag_doc', 'preset_linalg_final_v1'), true);
    assert.equal(isLegacyDemoRecord('rag_doc', 'user_exam_2026'), false);
    assert.equal(isLegacyDemoRecord('mistake', 'mock-m-1'), true);
    assert.equal(isLegacyDemoRecord('mistake', 'mock-m-2'), true);
    assert.equal(isLegacyDemoRecord('mistake', 'mock-m-3'), true);
    assert.equal(isLegacyDemoRecord('mistake', 'E021'), false);

    const store = new Map<string, string>();
    const prevWin = (globalThis as Record<string, unknown>).window;
    (globalThis as Record<string, unknown>).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, String(v)),
        removeItem: (k: string) => store.delete(k),
        clear: () => store.clear(),
        key: (i: number) => Array.from(store.keys())[i] ?? null,
        get length() {
          return store.size;
        }
      }
    };
    resetDexieReadyForReload();

    try {
      // 模拟旧设备残留：2 份预置样卷 + 1 份用户真题；3 道 mock 错题 + 1 道用户真实错题
      store.set(
        EXAM_DOCS_STORAGE_KEY,
        JSON.stringify([
          {
            id: 'preset_calculus_final_v1',
            fileName: 'calculus-final-2024.md',
            title: '内置高数样卷',
            subject: 'calculus',
            enabled: true,
            rawContent: '# 样卷\n## 1\n内容',
            chunkCount: 1,
            isPreset: true,
            uploadedAt: '2026-12-01T00:00:00.000Z'
          },
          {
            id: 'user_math_final_1',
            fileName: 'math-final.md',
            title: '高数期末真题',
            subject: 'calculus',
            enabled: true,
            rawContent: '# 真题\n## 1\n真实内容',
            chunkCount: 1,
            uploadedAt: '2026-12-28T00:00:00.000Z'
          }
        ])
      );
      store.set(
        MISTAKES_STORAGE_KEY,
        JSON.stringify([
          {
            id: 'mock-m-1',
            subject: 'calculus',
            topic: '示例错题',
            tags: ['示例'],
            question: '示例题干',
            correctIdea: '示例思路',
            source: 'manual',
            createdAt: '2026-12-13T10:30:00.000Z',
            mastered: false
          },
          {
            id: 'E021',
            subject: 'linalg',
            topic: '实对称矩阵正交化',
            tags: ['线代'],
            question: '真实错题 E021',
            correctIdea: '先检验正交再单位化',
            source: 'manual',
            createdAt: '2026-12-28T10:00:00.000Z',
            mastered: false
          }
        ])
      );

      const firstRun = await runLegacyDemoDataCleanupOnce();
      assert.equal(firstRun.ran, true);
      assert.deepEqual(firstRun.removedRagDocIds, ['preset_calculus_final_v1']);
      assert.deepEqual(firstRun.removedMistakeIds, ['mock-m-1']);
      assert.equal(store.get(LEGACY_DEMO_CLEANUP_FLAG_KEY), '1');

      // 验证用户真实记录丝毫未损
      const remainingDocs = JSON.parse(
        store.get(EXAM_DOCS_STORAGE_KEY) ?? '[]'
      ) as Array<{ id: string }>;
      assert.deepEqual(
        remainingDocs.map((d) => d.id),
        ['user_math_final_1']
      );
      const remainingMistakes = JSON.parse(
        store.get(MISTAKES_STORAGE_KEY) ?? '[]'
      ) as Array<{ id: string }>;
      assert.deepEqual(
        remainingMistakes.map((m) => m.id),
        ['E021']
      );

      // 验证同步墓碑与脏队列均已写入删除标记
      const tombstones = await loadSyncTombstones();
      assert.ok(tombstones[syncCompositeKey('rag_doc', 'preset_calculus_final_v1')]);
      assert.ok(tombstones[syncCompositeKey('mistake', 'mock-m-1')]);
      const dirty = await loadSyncDirtyQueue();
      assert.ok(
        dirty.some(
          (d) =>
            d.domain === 'mistake' &&
            d.recordId === 'mock-m-1' &&
            d.deleted === true
        )
      );

      // 第二次运行直接短路不再重复扫表
      const secondRun = await runLegacyDemoDataCleanupOnce();
      assert.equal(secondRun.ran, false);

      // 远端旧设备推送 mock-m-2 / preset_linalg_final_v1 时必须被 syncApplyRemote 忽略防复活
      const blockedMistake = await applyRemoteSyncRecord({
        domain: 'mistake',
        recordId: 'mock-m-2',
        updatedAt: '2026-12-29T00:00:00.000Z',
        deleted: false,
        value: {
          id: 'mock-m-2',
          subject: 'calculus',
          topic: '假错题复活测试',
          tags: ['示例'],
          question: 'q',
          correctIdea: 'c',
          source: 'manual',
          createdAt: '2026-12-13T11:00:00.000Z',
          mastered: false
        },
        tombstones: {}
      });
      assert.equal(blockedMistake.changedLocal, false);
      assert.equal(blockedMistake.resultingDeleted, true);

      const blockedPresetDoc = await applyRemoteSyncRecord({
        domain: 'rag_doc',
        recordId: 'preset_linalg_final_v1',
        updatedAt: '2026-12-29T00:00:00.000Z',
        deleted: false,
        value: {
          id: 'preset_linalg_final_v1',
          fileName: 'linalg-final-2024.md',
          title: '旧样卷',
          subject: 'linalg',
          enabled: true,
          rawContent: '# 旧样卷',
          chunkCount: 1,
          uploadedAt: '2026-12-01T00:00:00.000Z'
        },
        tombstones: {}
      });
      assert.equal(blockedPresetDoc.changedLocal, false);
      assert.equal(blockedPresetDoc.resultingDeleted, true);

      // 远端旧设备推送 demoMode: true 的设置时，本机必须强制归一为 demoMode: false
      store.set(
        SETTINGS_STORAGE_KEY,
        JSON.stringify({
          modelConfig: { baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-local', model: 'deepseek-flash', demoMode: false },
          toneConfig: { preset: 'encouraging', customNote: '' },
          enableRag: true
        })
      );
      await applyRemoteSyncRecord({
        domain: 'profile',
        recordId: 'sanitized_settings',
        updatedAt: '2026-12-29T00:00:00.000Z',
        deleted: false,
        value: {
          modelConfig: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash', demoMode: true },
          toneConfig: { preset: 'encouraging', customNote: '' },
          enableRag: true
        },
        tombstones: {}
      });
      assert.equal(loadAppSettings().modelConfig.demoMode, false);
      assert.equal(loadAppSettings().modelConfig.apiKey, 'sk-local');

      // decomposeLocalBundleToSyncRecords 绝不上报精确遗留演示 ID
      const decomposed = decomposeLocalBundleToSyncRecords({
        sessions: [],
        mistakes: [
          {
            id: 'mock-m-3',
            subject: 'linalg',
            topic: '旧示例',
            tags: ['线代'],
            question: 'q',
            correctIdea: 'c',
            source: 'manual',
            createdAt: '2026-12-13T14:00:00.000Z',
            mastered: true
          },
          {
            id: 'E021',
            subject: 'linalg',
            topic: '真实错题',
            tags: ['线代'],
            question: 'real',
            correctIdea: 'real',
            source: 'manual',
            createdAt: '2026-12-28T10:00:00.000Z',
            mastered: false
          }
        ],
        flashcards: [],
        memories: [],
        ragDocs: [
          {
            id: 'preset_calculus_final_v1',
            fileName: 'c.md',
            title: '旧样卷',
            subject: 'calculus',
            enabled: true,
            rawContent: '# 样卷',
            chunkCount: 1,
            uploadedAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z'
          }
        ],
        declarativePlugins: [],
        studyGuides: [],
        deadlines: [],
        todos: [],
        coachStateRows: [],
        coachJournals: [],
        mistakeCoachMetas: [],
        personalAgentProfile: {
          name: '管家',
          badge: '✦',
          userTitle: '',
          style: 'concise',
          customPrompt: '',
          dailyBriefingEnabled: true,
          ddlAlertDays: 3,
          browserNotifyEnabled: false
        },
        appearance: {
          themeId: 'parchment-light',
          customColors: {},
          fontScale: 'md',
          density: 'comfortable',
          activeGemId: 'builtin-gem-socratic',
          flashcardPluginEnabled: true,
          memoryInjectionEnabled: true,
          sidebarCollapsed: false
        },
        subjects: [],
        sanitizedSettings: sanitizeSettingsForBackup(loadAppSettings())
      });
      assert.equal(
        decomposed.some((r) => r.recordId === 'mock-m-3'),
        false
      );
      assert.equal(
        decomposed.some((r) => r.recordId === 'preset_calculus_final_v1'),
        false
      );
      assert.equal(
        decomposed.some((r) => r.domain === 'mistake' && r.recordId === 'E021'),
        true
      );
    } finally {
      (globalThis as Record<string, unknown>).window = prevWin;
      resetDexieReadyForReload();
    }
  });
});
