import { PSGC_NO_PROVINCE, addressInputSchema, type Address } from '@wonwoo/shared';
import { SelectField, TextField } from '../../components/ui';
import { getBarangays, getCities, getProvinces, getRegions } from '../../lib/checkout';
import { useAsync } from '../../lib/useAsync';

/** The new-address form's values (codes only; the API fills in the names). */
export interface AddressDraft {
  recipient_name: string;
  mobile: string;
  region_code: string;
  /** A province code, `none` for a city with no province, or '' when not chosen yet. */
  province_code: string;
  city_code: string;
  barangay_code: string;
  street_line: string;
  postal_code: string;
}

export const emptyAddress = (name = '', mobile = ''): AddressDraft => ({
  recipient_name: name,
  mobile,
  region_code: '',
  province_code: '',
  city_code: '',
  barangay_code: '',
  street_line: '',
  postal_code: '',
});

/** A saved address as form values (a city with no province becomes the `none` choice). */
export const addressToDraft = (a: Address): AddressDraft => ({
  recipient_name: a.recipient_name,
  mobile: a.mobile,
  region_code: a.region_code,
  province_code: a.province_code ?? PSGC_NO_PROVINCE,
  city_code: a.city_code,
  barangay_code: a.barangay_code,
  street_line: a.street_line,
  postal_code: a.postal_code ?? '',
});

/** The form values in the shape the API takes. */
export function toPayloadAddress(d: AddressDraft) {
  return {
    recipient_name: d.recipient_name,
    mobile: d.mobile,
    region_code: d.region_code,
    province_code: d.province_code && d.province_code !== PSGC_NO_PROVINCE ? d.province_code : null,
    city_code: d.city_code,
    barangay_code: d.barangay_code,
    street_line: d.street_line,
    postal_code: d.postal_code,
  };
}

export type AddressFieldErrors = Partial<Record<keyof AddressDraft, string>>;

/** Validates the form with the shared schema: the address to send, or the message per field. */
export function validateAddress(
  d: AddressDraft,
):
  | { ok: true; address: ReturnType<typeof addressInputSchema.parse> }
  | { ok: false; errors: AddressFieldErrors } {
  const parsed = addressInputSchema.safeParse(toPayloadAddress(d));
  if (parsed.success) return { ok: true, address: parsed.data };
  const errors: AddressFieldErrors = {};
  for (const issue of parsed.error.issues) {
    const field = issue.path[0] as keyof AddressDraft;
    errors[field] ??= issue.message;
  }
  return { ok: false, errors };
}

const none = async () => null;

/**
 * The province to use: regions with no provinces at all (NCR) skip the province step, so it is
 * `none` there without asking.
 */
export function useEffectiveProvince(draft: AddressDraft) {
  const provinces = useAsync(
    () => (draft.region_code ? getProvinces(draft.region_code) : none()),
    `provinces:${draft.region_code}`,
  );
  const noProvinceStep =
    !!provinces.data && provinces.data.items.length === 0 && provinces.data.hasIndependentCities;
  return {
    provinces,
    noProvinceStep,
    province: noProvinceStep ? PSGC_NO_PROVINCE : draft.province_code,
  };
}

/**
 * Philippine address with cascading PSGC dropdowns: region → province → city / municipality →
 * barangay (spec §8). Changing a level clears the levels below it.
 */
export function AddressForm({
  value,
  onChange,
  errors,
  idPrefix = 'addr',
}: {
  value: AddressDraft;
  onChange: (next: AddressDraft) => void;
  errors: Partial<Record<keyof AddressDraft, string>>;
  idPrefix?: string;
}) {
  const regions = useAsync(getRegions, 'regions');
  const { provinces, noProvinceStep, province } = useEffectiveProvince(value);
  const cities = useAsync(
    () => (value.region_code && province ? getCities(value.region_code, province) : none()),
    `cities:${value.region_code}:${province}`,
  );
  const barangays = useAsync(
    () => (value.city_code ? getBarangays(value.city_code) : none()),
    `barangays:${value.city_code}`,
  );

  const set = (patch: Partial<AddressDraft>) => onChange({ ...value, ...patch });
  const id = (name: string) => `${idPrefix}-${name}`;
  const loadingLabel = (loading: boolean, label: string) => (loading ? 'Loading…' : label);

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField
        id={id('name')}
        label="Full name"
        autoComplete="name"
        value={value.recipient_name}
        error={errors.recipient_name}
        onChange={(e) => set({ recipient_name: e.target.value })}
      />
      <TextField
        id={id('mobile')}
        label="Mobile number"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        placeholder="0917 123 4567"
        value={value.mobile}
        error={errors.mobile}
        onChange={(e) => set({ mobile: e.target.value })}
      />

      <SelectField
        id={id('region')}
        label="Region"
        value={value.region_code}
        error={errors.region_code}
        disabled={!regions.data}
        onChange={(e) =>
          set({ region_code: e.target.value, province_code: '', city_code: '', barangay_code: '' })
        }
      >
        <option value="">{loadingLabel(regions.loading, 'Choose a region')}</option>
        {regions.data?.map((r) => (
          <option key={r.code} value={r.code}>
            {r.name}
          </option>
        ))}
      </SelectField>

      {!noProvinceStep && (
        <SelectField
          id={id('province')}
          label="Province"
          value={value.province_code}
          error={errors.province_code}
          disabled={!value.region_code || !provinces.data}
          onChange={(e) => set({ province_code: e.target.value, city_code: '', barangay_code: '' })}
        >
          <option value="">
            {value.region_code
              ? loadingLabel(provinces.loading, 'Choose a province')
              : 'Choose a region first'}
          </option>
          {provinces.data?.items.map((p) => (
            <option key={p.code} value={p.code}>
              {p.name}
            </option>
          ))}
          {provinces.data?.hasIndependentCities && (
            <option value={PSGC_NO_PROVINCE}>Independent city (no province)</option>
          )}
        </SelectField>
      )}

      <SelectField
        id={id('city')}
        label="City / municipality"
        value={value.city_code}
        error={errors.city_code}
        disabled={!province || !cities.data}
        onChange={(e) => set({ city_code: e.target.value, barangay_code: '' })}
      >
        <option value="">
          {province
            ? loadingLabel(cities.loading, 'Choose a city or municipality')
            : 'Choose a province first'}
        </option>
        {cities.data?.map((c) => (
          <option key={c.code} value={c.code}>
            {c.name}
          </option>
        ))}
      </SelectField>

      <SelectField
        id={id('barangay')}
        label="Barangay"
        value={value.barangay_code}
        error={errors.barangay_code}
        disabled={!value.city_code || !barangays.data}
        onChange={(e) => set({ barangay_code: e.target.value })}
      >
        <option value="">
          {value.city_code
            ? loadingLabel(barangays.loading, 'Choose a barangay')
            : 'Choose a city first'}
        </option>
        {barangays.data?.map((b) => (
          <option key={b.code} value={b.code}>
            {b.name}
          </option>
        ))}
      </SelectField>

      <div className="sm:col-span-2">
        <TextField
          id={id('street')}
          label="House no., street, building"
          autoComplete="street-address"
          placeholder="Unit 4B, 123 Sample St."
          value={value.street_line}
          error={errors.street_line}
          onChange={(e) => set({ street_line: e.target.value })}
        />
      </div>
      <TextField
        id={id('postal')}
        label="Postal code (optional)"
        inputMode="numeric"
        autoComplete="postal-code"
        maxLength={4}
        value={value.postal_code}
        error={errors.postal_code}
        onChange={(e) => set({ postal_code: e.target.value })}
      />
      {(regions.error || provinces.error || cities.error || barangays.error) && (
        <p className="text-sm text-bad sm:col-span-2" role="alert">
          The address lists could not load. Check your connection and reload the page.
        </p>
      )}
    </div>
  );
}
