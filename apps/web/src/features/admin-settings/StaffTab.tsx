import { useState } from 'react';
import type { StaffMember } from '@wonwoo/shared';
import { ErrorLine, LoadState, Panel, useAction } from '../../components/admin/kit';
import { Badge, Button, TextField, useToast } from '../../components/ui';
import { useAuth } from '../auth/context';
import { addStaff, getStaff, setStaffBlocked, setStaffRole } from '../../lib/adminShop';
import { useAsync } from '../../lib/useAsync';

// Staff accounts (feature-spec §26, owner only). The person signs up as a customer first; the owner
// then makes that account staff by its email. Owners cannot change themselves or each other.

function MemberRow({
  member,
  isSelf,
  onChanged,
}: {
  member: StaffMember;
  isSelf: boolean;
  onChanged: () => void;
}) {
  const toast = useToast();
  const { busy, error, run } = useAction();
  const locked = member.role === 'owner' || isSelf;
  const act = (action: () => Promise<unknown>, message: string) => async () => {
    if (await run(action)) {
      toast(message);
      onChanged();
    }
  };
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0">
          <span className="block truncate font-bold">{member.fullName ?? member.email}</span>
          <span className="block truncate text-sm text-muted">{member.email}</span>
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <Badge tone={member.role === 'owner' ? 'dark' : 'blue'}>{member.role}</Badge>
          {member.isBlocked && <Badge tone="red">blocked</Badge>}
          {locked ? (
            <span className="text-xs text-muted">{isSelf ? 'This is you' : 'Owner'}</span>
          ) : (
            <>
              <Button
                variant="secondary"
                size="sm"
                busy={busy}
                onClick={act(
                  () => setStaffBlocked(member.id, !member.isBlocked),
                  member.isBlocked ? 'Unblocked' : 'Blocked',
                )}
              >
                {member.isBlocked ? 'Unblock' : 'Block'}
              </Button>
              <Button
                variant="danger"
                size="sm"
                busy={busy}
                onClick={act(() => setStaffRole(member.id, 'customer'), 'Removed from staff')}
              >
                Remove from staff
              </Button>
            </>
          )}
        </span>
      </div>
      <div className="mt-2">
        <ErrorLine message={error} />
      </div>
    </li>
  );
}

export function StaffTab() {
  const staff = useAsync(getStaff, 'staff');
  const { profile } = useAuth();
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [email, setEmail] = useState('');
  return (
    <div className="space-y-5">
      <Panel title="Staff and owners">
        <LoadState
          loading={staff.loading}
          error={staff.error}
          onRetry={staff.reload}
          ready={!!staff.data}
        >
          <ul className="divide-y divide-line">
            {staff.data?.map((m) => (
              <MemberRow
                key={`${m.id}-${m.role}-${m.isBlocked}`}
                member={m}
                isSelf={m.id === profile?.id}
                onChanged={staff.reload}
              />
            ))}
          </ul>
        </LoadState>
      </Panel>
      <Panel title="Add a staff member">
        <p className="mb-3 text-sm text-muted">
          They need a customer account first (sign up on the shop). Enter the email they used.
        </p>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => addStaff(email.trim()))) {
              toast('Staff member added');
              setEmail('');
              staff.reload();
            }
          }}
        >
          <div className="min-w-56 flex-1">
            <TextField
              id="staff-email"
              label="Email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <Button type="submit" busy={busy}>
            Make staff
          </Button>
          <div className="w-full">
            <ErrorLine message={error} />
          </div>
        </form>
      </Panel>
    </div>
  );
}
