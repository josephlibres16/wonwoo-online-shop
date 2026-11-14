import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatPeso, pesosToCentavos } from '../src/money.js';

describe('formatPeso', () => {
  it('drops .00 and keeps real centavos', () => {
    assert.equal(formatPeso(0), '₱0');
    assert.equal(formatPeso(100), '₱1');
    assert.equal(formatPeso(129900), '₱1,299');
    assert.equal(formatPeso(129950), '₱1,299.50');
    assert.equal(formatPeso(5), '₱0.05');
    assert.equal(formatPeso(123456789), '₱1,234,567.89');
  });
});

describe('pesosToCentavos', () => {
  it('parses whole and decimal pesos without floats', () => {
    assert.equal(pesosToCentavos('1299'), 129900);
    assert.equal(pesosToCentavos('1299.5'), 129950);
    assert.equal(pesosToCentavos('1299.50'), 129950);
    assert.equal(pesosToCentavos('0.05'), 5);
    assert.equal(pesosToCentavos(' 10 '), 1000);
    // 0.1 + 0.2 style traps: exact because the string is split, not multiplied.
    assert.equal(pesosToCentavos('19.99'), 1999);
    assert.equal(pesosToCentavos('1.15'), 115);
  });

  it('refuses anything that is not a peso amount', () => {
    for (const bad of ['', 'abc', '-5', '1.234', '1,299', '₱10', '1e3', '.5', '10.']) {
      assert.throws(() => pesosToCentavos(bad), /Invalid peso amount/, JSON.stringify(bad));
    }
  });

  it('round-trips with formatPeso', () => {
    for (const c of [0, 1, 99, 100, 101, 129950, 999999999]) {
      const text = formatPeso(c).replace('₱', '').replace(/,/g, '');
      assert.equal(pesosToCentavos(text), c);
    }
  });
});
