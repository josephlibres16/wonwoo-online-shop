import { describe, expect, it } from 'vitest';
import { centavosToPesoInput, pesoInputToCentavos } from './kit';

describe('peso inputs (admin forms)', () => {
  it('writes centavos as a plain peso amount with two decimals when there are cents', () => {
    expect(centavosToPesoInput(123450)).toBe('1234.50');
    expect(centavosToPesoInput(123405)).toBe('1234.05');
    expect(centavosToPesoInput(129900)).toBe('1299');
    expect(centavosToPesoInput(0)).toBe('0');
  });

  it('reads what it writes back to the same centavos', () => {
    for (const c of [123450, 123405, 129900, 1]) {
      expect(pesoInputToCentavos(centavosToPesoInput(c))).toBe(c);
    }
  });
});
