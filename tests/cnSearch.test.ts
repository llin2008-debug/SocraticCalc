import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { reconstructOpenAlexAbstract } from '../functions/api/search.ts';
import {
  lookupLocalMathTheorems,
  MATH_THEOREMS
} from '../src/lib/rag/mathTheorems.ts';
import {
  CN_MATH_TERMS,
  translateMathQueryForAcademicSearch
} from '../src/lib/search/cnMathTerms.ts';

describe('mathTheorems', () => {
  it('contains 50-65 well-formed core undergraduate math theorems', () => {
    assert.ok(
      MATH_THEOREMS.length >= 50 && MATH_THEOREMS.length <= 65,
      `Expected 50-65 theorems, got ${MATH_THEOREMS.length}`
    );

    const ids = new Set<string>();
    for (const item of MATH_THEOREMS) {
      assert.ok(item.id.trim().length > 0);
      assert.ok(!ids.has(item.id), `Duplicate theorem id: ${item.id}`);
      ids.add(item.id);
      assert.ok(item.title.trim().length > 0);
      assert.ok(Array.isArray(item.aliases) && item.aliases.length > 0);
      assert.ok(
        item.subject === 'calculus' ||
          item.subject === 'linalg' ||
          item.subject === 'probability'
      );
      assert.ok(item.statement.includes('$'), `Missing LaTeX in ${item.id}`);
      assert.ok(item.conditions.trim().length > 0);
      assert.ok(item.commonPitfall.trim().length > 0);
    }
  });

  it('accurately hits key theorems across calculus, linalg and probability', () => {
    const clt = lookupLocalMathTheorems('中心极限定理的条件是什么？');
    assert.ok(clt.length > 0, 'Expected hit for 中心极限定理');
    assert.match(clt[0].title, /中心极限定理/);
    assert.ok(clt[0].conditions.length > 0);
    assert.ok(clt[0].statement.includes('$'));

    const gs = lookupLocalMathTheorems('施密特正交化公式怎么写');
    assert.ok(gs.length > 0, 'Expected hit for 施密特正交化');
    assert.equal(gs[0].title, '施密特正交化');
    assert.ok(gs[0].statement.includes('\\beta'));

    const lagrange = lookupLocalMathTheorems('拉格朗日中值定理');
    assert.ok(lagrange.length > 0, 'Expected hit for 拉格朗日中值定理');
    assert.equal(lagrange[0].title, '拉格朗日中值定理');
    assert.ok(lagrange[0].conditions.includes('连续'));
  });

  it('returns empty array for unrelated or purely generic queries', () => {
    assert.deepEqual(lookupLocalMathTheorems('今天晚饭吃什么'), []);
    assert.deepEqual(lookupLocalMathTheorems('明天天气怎么样'), []);
    assert.deepEqual(lookupLocalMathTheorems(''), []);
    assert.deepEqual(lookupLocalMathTheorems('定理'), []);
  });
});

describe('cnMathTerms & OpenAlex helper', () => {
  it('maintains 60-80 Chinese-English math term mappings', () => {
    assert.ok(
      CN_MATH_TERMS.length >= 60 && CN_MATH_TERMS.length <= 80,
      `Expected 60-80 mappings, got ${CN_MATH_TERMS.length}`
    );
  });

  it('translates composite Chinese math queries without duplicate substring noise', () => {
    const q1 = translateMathQueryForAcademicSearch(
      '中心极限定理与拉格朗日中值定理和二次型的关系'
    );
    assert.ok(q1.matchedTerms.includes('Central Limit Theorem'));
    assert.ok(q1.matchedTerms.includes('Lagrange Mean Value Theorem'));
    assert.ok(q1.matchedTerms.includes('quadratic form'));
    assert.ok(q1.translated.includes('Central Limit Theorem'));
    assert.ok(q1.translated.includes('Lagrange Mean Value Theorem'));
    assert.ok(q1.translated.includes('quadratic form'));

    // 施密特正交化应匹配长词而非重复拆出施密特
    const q2 = translateMathQueryForAcademicSearch('请解释施密特正交化与正交变换');
    assert.ok(q2.matchedTerms.includes('Gram-Schmidt orthogonalization'));
    assert.ok(q2.matchedTerms.includes('orthogonal transformation'));
    assert.ok(!q2.matchedTerms.includes('Gram-Schmidt'));

    // 单独查施密特仍应命中
    const q3 = translateMathQueryForAcademicSearch('施密特方法');
    assert.ok(q3.matchedTerms.includes('Gram-Schmidt'));

    // 贝叶斯与隐函数
    const q4 = translateMathQueryForAcademicSearch('贝叶斯与隐函数求导');
    assert.ok(q4.matchedTerms.includes('Bayes theorem'));
    assert.ok(q4.matchedTerms.includes('implicit function'));
  });

  it('reconstructs OpenAlex abstract_inverted_index safely and truncates at 240 chars', () => {
    const sample = {
      Central: [0],
      limit: [1],
      theorem: [2],
      states: [3],
      convergence: [4],
      ignored: [-1, 999]
    };
    assert.equal(
      reconstructOpenAlexAbstract(sample, 240),
      'Central limit theorem states convergence'
    );

    const longIndex: Record<string, number[]> = {};
    for (let i = 0; i < 80; i += 1) {
      longIndex[`mathematics${i}`] = [i];
    }
    const truncated = reconstructOpenAlexAbstract(longIndex, 240);
    assert.ok(truncated.endsWith('...'));
    assert.ok(truncated.length <= 243);
    assert.equal(reconstructOpenAlexAbstract(null), '');
  });
});
