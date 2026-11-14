import { formatPeso, type AdminPaymentStats } from '@wonwoo/shared';
import { Skeleton } from '../../components/ui';
import { duration } from './format';

function Stat({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: number;
  note: string;
  tone: string;
}) {
  return (
    <div className="rounded-card border border-line bg-white p-4 shadow-card sm:p-5">
      <p className="text-sm text-muted">{label}</p>
      <p className={`mt-1 text-3xl font-extrabold sm:text-4xl ${tone}`}>{value}</p>
      <p className="mt-1 truncate text-xs text-muted sm:text-sm">{note}</p>
    </div>
  );
}

/** The four cards over the queue (feature-spec §18/§19). "Today" is the Manila date. */
export function StatCards({ stats }: { stats: AdminPaymentStats | undefined }) {
  if (!stats)
    return (
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4" aria-busy="true">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-28" />
        ))}
      </div>
    );
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
      <Stat
        label="Receipts to verify"
        value={stats.pendingCount}
        note={
          stats.oldestPendingAt ? `Oldest: ${duration(stats.oldestPendingAt)} ago` : 'All caught up'
        }
        tone="text-primary"
      />
      <Stat
        label="Verified today"
        value={stats.approvedTodayCount}
        note={`${formatPeso(stats.approvedTodayCentavos)} confirmed`}
        tone="text-ok"
      />
      <Stat
        label="Flagged"
        value={stats.flaggedCount}
        note="Mismatch, duplicate or late"
        tone="text-bad"
      />
      <Stat
        label="Due in 6 hours"
        value={stats.dueSoonCount}
        note="Unpaid, deadline close"
        tone="text-warn"
      />
    </div>
  );
}
