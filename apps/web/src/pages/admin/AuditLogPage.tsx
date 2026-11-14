import { useSearchParams } from 'react-router-dom';
import { Badge, Button, SelectField, Skeleton } from '../../components/ui';
import { getAuditLog } from '../../lib/admin';
import { manilaDate } from '../../lib/dates';
import { useAsync } from '../../lib/useAsync';

// Owner-only audit log (feature-spec §26): who did what, and when. The database writes every row
// (review_payment, reinstate_order, receipt views, and the audit trigger on staff-edited tables).

const ACTIONS: { value: string; label: string }[] = [
  { value: '', label: 'All actions' },
  { value: 'payment.', label: 'Payment reviews' },
  { value: 'payment.approve', label: 'Payment approved' },
  { value: 'payment.reject', label: 'Payment rejected' },
  { value: 'receipt.view', label: 'Receipt opened' },
  { value: 'order.', label: 'Order changes' },
];

/** UUIDs are cut to their first 8 characters; other ids (setting keys) stay whole. */
const shortId = (id: string) => (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(id) ? id.slice(0, 8) : id);

const json = (v: unknown) => (v === null || v === undefined ? '—' : JSON.stringify(v, null, 2));

export function AuditLogPage() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const action = params.get('action') ?? '';
  const log = useAsync(() => getAuditLog(page, action), `${page}|${action}`);
  const pages = log.data ? Math.max(1, Math.ceil(log.data.total / log.data.pageSize)) : 1;

  const go = (next: { page?: number; action?: string }) => {
    const p = new URLSearchParams();
    const a = next.action ?? action;
    if (a) p.set('action', a);
    if ((next.page ?? 1) > 1) p.set('page', String(next.page));
    setParams(p);
  };

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold sm:text-4xl">Audit log</h1>
          <p className="mt-1 text-muted">Every admin action, with who did it and when (PH time).</p>
        </div>
        <div className="w-full sm:w-64">
          <SelectField
            id="audit-action"
            label="Show"
            value={action}
            onChange={(e) => go({ action: e.target.value })}
          >
            {ACTIONS.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </SelectField>
        </div>
      </header>

      <section className="rounded-card border border-line bg-white p-3 shadow-card sm:p-5">
        {log.error ? (
          <div className="py-10 text-center">
            <p className="text-sm text-bad">The audit log could not load.</p>
            <Button variant="secondary" size="sm" className="mt-3" onClick={log.reload}>
              Try again
            </Button>
          </div>
        ) : !log.data ? (
          <div className="space-y-2" aria-busy="true">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : log.data.rows.length === 0 ? (
          <p className="py-12 text-center text-sm text-muted">Nothing logged yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {log.data.rows.map((row) => (
              <li key={row.id} className="py-3">
                <details>
                  <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="w-32 shrink-0 text-sm text-muted">
                      {manilaDate(row.createdAt, true)}
                    </span>
                    <Badge tone="dark" className="normal-case! tracking-normal!">
                      {row.action}
                    </Badge>
                    <span className="min-w-0 flex-1 truncate text-sm">
                      <span className="font-semibold">
                        {row.actorName ?? row.actorEmail ?? (row.actorId ? 'Unknown' : 'System')}
                      </span>
                      {row.actorRole && <span className="text-muted"> ({row.actorRole})</span>}
                      <span className="text-muted">
                        {' '}
                        · {row.entity}
                        {row.entityId && ` ${shortId(row.entityId)}`}
                      </span>
                    </span>
                  </summary>
                  <div className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
                    <div>
                      <p className="font-bold">Before</p>
                      <pre className="mt-1 max-h-64 overflow-auto rounded-lg bg-page p-2">
                        {json(row.before)}
                      </pre>
                    </div>
                    <div>
                      <p className="font-bold">After</p>
                      <pre className="mt-1 max-h-64 overflow-auto rounded-lg bg-page p-2">
                        {json(row.after)}
                      </pre>
                    </div>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}

        {log.data && pages > 1 && (
          <div className="mt-4 flex items-center justify-between text-sm">
            <Button
              variant="ghost"
              size="sm"
              disabled={page <= 1}
              onClick={() => go({ page: page - 1 })}
            >
              ← Newer
            </Button>
            <span className="text-muted">
              Page {page} of {pages}
            </span>
            <Button
              variant="ghost"
              size="sm"
              disabled={page >= pages}
              onClick={() => go({ page: page + 1 })}
            >
              Older →
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}
