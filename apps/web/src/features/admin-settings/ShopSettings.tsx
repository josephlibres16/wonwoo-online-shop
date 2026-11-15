import { useState, type FormEvent } from 'react';
import type { SettingsFields } from '@wonwoo/shared';
import {
  ErrorLine,
  LoadState,
  Panel,
  centavosToPesoInput,
  pesoInputToCentavos,
  useAction,
} from '../../components/admin/kit';
import { Button, Checkbox, TextField, useToast } from '../../components/ui';
import { getSettings, saveSettings } from '../../lib/adminShop';
import { useAsync } from '../../lib/useAsync';

// Shop settings (feature-spec §26, owner only): the announcement strip, store closed, payment
// timing, packaging fee, staff alert email and the footer contact links.

function SettingsForm({ initial, onSaved }: { initial: SettingsFields; onSaved: () => void }) {
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [v, setV] = useState({
    announcement: initial.announcement,
    store_closed: initial.store_closed,
    payment_deadline_hours: String(initial.payment_deadline_hours),
    reminder_hours_before: String(initial.reminder_hours_before),
    late_upload_days: String(initial.late_upload_days),
    receipt_retention_days: String(initial.receipt_retention_days),
    packaging_fee: centavosToPesoInput(initial.packaging_fee_centavos),
    staff_alert_email: initial.staff_alert_email,
    contact_email: initial.contact_email,
    messenger_url: initial.messenger_url,
    facebook_url: initial.facebook_url,
    instagram_url: initial.instagram_url,
    x_url: initial.x_url,
  });
  const [localError, setLocalError] = useState<string | null>(null);
  const set = (key: keyof typeof v) => (e: { target: { value: string } }) =>
    setV((prev) => ({ ...prev, [key]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const fee = pesoInputToCentavos(v.packaging_fee);
    if (fee === null) return setLocalError('Enter the packaging fee like 20 or 20.50');
    const whole = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s) : NaN);
    const deadline = whole(v.payment_deadline_hours);
    const reminder = whole(v.reminder_hours_before);
    const late = whole(v.late_upload_days);
    const retention = whole(v.receipt_retention_days);
    if ([deadline, reminder, late, retention].some(Number.isNaN))
      return setLocalError('Hours and days must be whole numbers.');
    setLocalError(null);
    const saved = await run(() =>
      saveSettings({
        announcement: v.announcement.trim(),
        store_closed: v.store_closed,
        payment_deadline_hours: deadline,
        reminder_hours_before: reminder,
        late_upload_days: late,
        receipt_retention_days: retention,
        packaging_fee_centavos: fee,
        staff_alert_email: v.staff_alert_email.trim(),
        contact_email: v.contact_email.trim(),
        messenger_url: v.messenger_url.trim(),
        facebook_url: v.facebook_url.trim(),
        instagram_url: v.instagram_url.trim(),
        x_url: v.x_url.trim(),
      }),
    );
    if (saved) {
      toast('Settings saved');
      onSaved();
    }
  };

  return (
    <form onSubmit={submit} className="space-y-5">
      <Panel title="Storefront">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="md:col-span-2">
            <TextField
              id="s-announcement"
              label="Announcement strip"
              value={v.announcement}
              onChange={set('announcement')}
              maxLength={200}
              hint="Shown above the header on every customer page. Empty = the default tagline."
            />
          </div>
          <div className="md:col-span-2">
            <Checkbox
              label="Store closed (checkout is switched off; browsing still works)"
              checked={v.store_closed}
              onChange={(e) => setV((p) => ({ ...p, store_closed: e.target.checked }))}
            />
          </div>
        </div>
      </Panel>

      <Panel title="Payment and fees">
        <div className="grid gap-4 md:grid-cols-2">
          <TextField
            id="s-deadline"
            label="Payment deadline (hours)"
            inputMode="numeric"
            value={v.payment_deadline_hours}
            onChange={set('payment_deadline_hours')}
            hint="Unpaid orders are cancelled after this."
          />
          <TextField
            id="s-reminder"
            label="Reminder (hours before the deadline)"
            inputMode="numeric"
            value={v.reminder_hours_before}
            onChange={set('reminder_hours_before')}
          />
          <TextField
            id="s-late"
            label="Late receipt window (days)"
            inputMode="numeric"
            value={v.late_upload_days}
            onChange={set('late_upload_days')}
            hint="A receipt is still accepted this long after an order was cancelled for non-payment."
          />
          <TextField
            id="s-retention"
            label="Keep receipt files (days)"
            inputMode="numeric"
            value={v.receipt_retention_days}
            onChange={set('receipt_retention_days')}
            hint="A receipt image is deleted this long after its order is delivered, cancelled or refunded (30 to 3650). The payment record stays."
          />
          <TextField
            id="s-packaging"
            label="Packaging fee (₱ per order)"
            inputMode="decimal"
            value={v.packaging_fee}
            onChange={set('packaging_fee')}
            hint="Applies to orders placed from now on."
          />
          <TextField
            id="s-alert"
            label="Staff alert email"
            type="email"
            value={v.staff_alert_email}
            onChange={set('staff_alert_email')}
            hint="Told when a new receipt arrives."
          />
        </div>
      </Panel>

      <Panel title="Footer contact and chat">
        <div className="grid gap-4 md:grid-cols-2">
          <TextField
            id="s-email"
            label="Contact email"
            type="email"
            value={v.contact_email}
            onChange={set('contact_email')}
          />
          <TextField
            id="s-messenger"
            label="Messenger link"
            placeholder="https://m.me/yourpage"
            value={v.messenger_url}
            onChange={set('messenger_url')}
            hint="The chat button on every page opens this."
          />
          <TextField
            id="s-facebook"
            label="Facebook"
            placeholder="https://facebook.com/…"
            value={v.facebook_url}
            onChange={set('facebook_url')}
          />
          <TextField
            id="s-instagram"
            label="Instagram"
            placeholder="https://instagram.com/…"
            value={v.instagram_url}
            onChange={set('instagram_url')}
          />
          <TextField
            id="s-x"
            label="X"
            placeholder="https://x.com/…"
            value={v.x_url}
            onChange={set('x_url')}
          />
        </div>
      </Panel>

      <div className="space-y-3">
        <ErrorLine message={localError ?? error} />
        <Button type="submit" busy={busy}>
          Save settings
        </Button>
      </div>
    </form>
  );
}

export function ShopSettingsTab() {
  const settings = useAsync(getSettings, 'settings');
  return (
    <LoadState
      loading={settings.loading}
      error={settings.error}
      onRetry={settings.reload}
      ready={!!settings.data}
    >
      {settings.data && (
        <SettingsForm
          key={JSON.stringify(settings.data)}
          initial={settings.data}
          onSaved={settings.reload}
        />
      )}
    </LoadState>
  );
}
