import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { verifyMathNumerically } from '../src/lib/agent/mathVerifier';

describe('mathVerifier', () => {
  it('verifies equivalence mode (positive and negative)', () => {
    const trig = verifyMathNumerically({
      mode: 'equivalence',
      exprA: 'sin(x)^2 + cos(x)^2',
      exprB: '1'
    });
    assert.equal(trig.ok, true);
    assert.equal(trig.verified, true);
    assert.ok((trig.validPoints ?? 0) >= 5);

    const latex = verifyMathNumerically({
      mode: 'equivalence',
      exprA: '\\frac{1 - \\cos(2x)}{2}',
      exprB: '\\sin^2(x)'
    });
    assert.equal(latex.ok, true);
    assert.equal(latex.verified, true);

    const rational = verifyMathNumerically({
      mode: 'equivalence',
      exprA: '(x^2 - 1)/(x - 1)',
      exprB: 'x + 1'
    });
    assert.equal(rational.ok, true);
    assert.equal(rational.verified, true);

    const mismatch = verifyMathNumerically({
      mode: 'equivalence',
      exprA: 'sin(x)',
      exprB: 'cos(x)'
    });
    assert.equal(mismatch.ok, true);
    assert.equal(mismatch.verified, false);
  });

  it('verifies derivative mode (positive and negative)', () => {
    const poly = verifyMathNumerically({
      mode: 'derivative',
      expr: 'x^3 + 2x',
      expected: '3x^2 + 2'
    });
    assert.equal(poly.ok, true);
    assert.equal(poly.verified, true);

    const chain = verifyMathNumerically({
      mode: 'derivative',
      expr: 'sin(2x)',
      expected: '2cos(2x)'
    });
    assert.equal(chain.ok, true);
    assert.equal(chain.verified, true);

    const lnDeriv = verifyMathNumerically({
      mode: 'derivative',
      expr: 'ln(x)',
      expected: '1/x',
      domain: [0.2, 4]
    });
    assert.equal(lnDeriv.ok, true);
    assert.equal(lnDeriv.verified, true);

    const wrong = verifyMathNumerically({
      mode: 'derivative',
      expr: 'x^3',
      expected: '2x^2'
    });
    assert.equal(wrong.ok, true);
    assert.equal(wrong.verified, false);
  });

  it('verifies indefinite_integral mode with + C invariance', () => {
    const plusConst = verifyMathNumerically({
      mode: 'indefinite_integral',
      integrand: '2x',
      antiderivative: 'x^2 + 7'
    });
    assert.equal(plusConst.ok, true);
    assert.equal(plusConst.verified, true);

    const symbolicC = verifyMathNumerically({
      mode: 'indefinite_integral',
      integrand: 'cos(x)',
      antiderivative: 'sin(x) + C'
    });
    assert.equal(symbolicC.ok, true);
    assert.equal(symbolicC.verified, true);

    const lnAbs = verifyMathNumerically({
      mode: 'indefinite_integral',
      integrand: '1/x',
      antiderivative: '\\ln|x| + C'
    });
    assert.equal(lnAbs.ok, true);
    assert.equal(lnAbs.verified, true);

    const wrong = verifyMathNumerically({
      mode: 'indefinite_integral',
      integrand: 'x^2',
      antiderivative: 'x^3'
    });
    assert.equal(wrong.ok, true);
    assert.equal(wrong.verified, false);
  });

  it('verifies definite_integral mode with constant expressions', () => {
    const third = verifyMathNumerically({
      mode: 'definite_integral',
      integrand: 'x^2',
      lower: 0,
      upper: 1,
      expectedValue: '1/3'
    });
    assert.equal(third.ok, true);
    assert.equal(third.verified, true);

    const sine = verifyMathNumerically({
      mode: 'definite_integral',
      integrand: 'sin(x)',
      lower: 0,
      upper: 'pi',
      expectedValue: 2
    });
    assert.equal(sine.ok, true);
    assert.equal(sine.verified, true);

    const arctan = verifyMathNumerically({
      mode: 'definite_integral',
      integrand: '1/(1 + x^2)',
      lower: 0,
      upper: 1,
      expectedValue: 'pi/4'
    });
    assert.equal(arctan.ok, true);
    assert.equal(arctan.verified, true);

    const wrong = verifyMathNumerically({
      mode: 'definite_integral',
      integrand: 'x^2',
      lower: 0,
      upper: 1,
      expectedValue: 0.5
    });
    assert.equal(wrong.ok, true);
    assert.equal(wrong.verified, false);
  });

  it('verifies equation_root mode (positive and negative)', () => {
    const sqrt2 = verifyMathNumerically({
      mode: 'equation_root',
      lhs: 'x^2 - 2',
      rhs: '0',
      root: 'sqrt(2)'
    });
    assert.equal(sqrt2.ok, true);
    assert.equal(sqrt2.verified, true);

    const trigRoot = verifyMathNumerically({
      mode: 'equation_root',
      lhs: 'sin(x)',
      rhs: '0.5',
      root: 'pi/6'
    });
    assert.equal(trigRoot.ok, true);
    assert.equal(trigRoot.verified, true);

    const wrong = verifyMathNumerically({
      mode: 'equation_root',
      lhs: 'x^2 - 2',
      rhs: '0',
      root: 1.5
    });
    assert.equal(wrong.ok, true);
    assert.equal(wrong.verified, false);
  });

  it('handles unary minus precedence, right-associative power, and implicit multiplication', () => {
    const unaryPow = verifyMathNumerically({
      mode: 'equivalence',
      exprA: '-x^2',
      exprB: '-(x^2)'
    });
    assert.equal(unaryPow.ok, true);
    assert.equal(unaryPow.verified, true);

    const rightAssoc = verifyMathNumerically({
      mode: 'equivalence',
      exprA: '2^3^2',
      exprB: '512'
    });
    assert.equal(rightAssoc.ok, true);
    assert.equal(rightAssoc.verified, true);

    const implicitMul = verifyMathNumerically({
      mode: 'equivalence',
      exprA: '2x + 3(x + 1)',
      exprB: '5x + 3'
    });
    assert.equal(implicitMul.ok, true);
    assert.equal(implicitMul.verified, true);
  });

  it('rejects malicious or arbitrary identifier payloads safely', () => {
    const payloads = [
      'process.exit(1)',
      'window.alert(1)',
      "constructor.constructor('return 1')()",
      "globalThis.fetch('http://example.com')",
      '__proto__',
      "eval('1+1')",
      "Function('return 1')()"
    ];

    for (const payload of payloads) {
      const res = verifyMathNumerically({
        mode: 'equivalence',
        exprA: payload,
        exprB: '1'
      });
      assert.equal(res.ok, false, `Payload must be rejected: ${payload}`);
      assert.equal(res.verified, false, `Payload must never verify: ${payload}`);
    }
  });
});
