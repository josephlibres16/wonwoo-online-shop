import { z } from 'zod';

/** Money is always integer centavos (₱1.00 = 100). Never a float. */
export const centavosSchema = z.number().int().nonnegative();
export type Centavos = z.infer<typeof centavosSchema>;

/** Format centavos for display only, e.g. 129900 -> "₱1,299.00". */
export function formatPeso(centavos: Centavos): string {
  const whole = Math.trunc(centavos / 100);
  const cents = String(centavos % 100).padStart(2, '0');
  return `₱${whole.toLocaleString('en-PH')}.${cents}`;
}

/** Parse a decimal peso string ("1299" or "1299.50") to centavos without floats. */
export function pesosToCentavos(input: string): Centavos {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!match) throw new Error(`Invalid peso amount: ${input}`);
  const whole = Number(match[1]);
  const cents = Number((match[2] ?? '').padEnd(2, '0'));
  return whole * 100 + cents;
}
