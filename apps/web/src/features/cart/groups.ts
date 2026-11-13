import type { CartBatch } from '@wonwoo/shared';
import { manilaDate } from '../../lib/dates';

/** Heading for one of the orders a cart splits into (spec §7: one on-hand, one per pre-order batch). */
export function groupTitle(group: { kind: 'onhand' | 'preorder'; batch: CartBatch | null }) {
  if (group.kind === 'onhand' || !group.batch) {
    return { title: 'On-hand items', subtitle: 'Ships from our PH warehouse once paid' };
  }
  return {
    title: `Pre-order · ${group.batch.name}`,
    subtitle: [
      `Cut-off ${manilaDate(group.batch.cutoffAt, true)}`,
      group.batch.etaText && `est. arrival in PH ${group.batch.etaText}`,
    ]
      .filter(Boolean)
      .join(' · '),
  };
}
