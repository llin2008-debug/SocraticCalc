import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ChatSession } from '../src/components/chat/chatStorage';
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
  mergeCoachJournalRecord,
  mergeFlashcardRecord,
  mergeLwwRecord,
  mergeMistakeCoachMetaRecord,
  mergeSessionRecord
} from '../src/lib/sync/mergeEngine.ts';
import type { CoachJournalRecord, MistakeCoachMeta } from '../src/types/coach';
import type { FlashcardItem } from '../src/types/flashcard';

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
