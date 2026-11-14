import { formatPeso, type AdminCheckSummary } from '@wonwoo/shared';
import type { Tone } from '../../components/ui';

/** "just now", "5m ago", "2h ago", "3d ago". */
export function timeAgo(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/** "9 hours", "25 minutes": how long ago, without "ago". */
export function duration(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'}`;
  return `${Math.floor(hours / 24)} days`;
}

/** Centavos as the text of a peso input: 112000 -> "1120.00". No floats. */
export function centavosToInput(centavos: number): string {
  return `${Math.trunc(centavos / 100)}.${String(centavos % 100).padStart(2, '0')}`;
}

export interface Chip {
  tone: Tone;
  label: string;
}

/** Amount check: matches (green), short (red) or over (blue). Null when there is no check row. */
export function amountChip(diff: number | null): Chip | null {
  if (diff === null) return null;
  if (diff === 0) return { tone: 'green', label: 'Amount matches' };
  if (diff < 0) return { tone: 'red', label: `${formatPeso(-diff)} short` };
  return { tone: 'blue', label: `${formatPeso(diff)} over` };
}

/**
 * The single chip the queue shows for a row: the most serious check that fired, in the status
 * colours from CLAUDE.md (red short or duplicate, amber reused reference or late, green all clear).
 */
export function queueChip(checks: AdminCheckSummary): Chip {
  if (checks.duplicateReceipt) return { tone: 'red', label: 'Duplicate receipt' };
  if (checks.amountDiffCentavos !== null && checks.amountDiffCentavos < 0)
    return amountChip(checks.amountDiffCentavos)!;
  if (checks.referenceReused) return { tone: 'amber', label: 'Ref. no. used before' };
  if (checks.isLate) return { tone: 'amber', label: 'Late' };
  return amountChip(checks.amountDiffCentavos) ?? { tone: 'grey', label: 'Not checked' };
}
