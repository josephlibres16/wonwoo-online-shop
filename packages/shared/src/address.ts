import { z } from 'zod';
import { fullNameSchema, phMobileSchema } from './auth.js';

// Philippine addresses with PSGC (Philippine Standard Geographic Code) dropdowns: region → province →
// city / municipality → barangay. The client sends codes only; the API checks that they belong
// together and fills in the names from its own copy of the PSGC dataset.

const psgcCode = z.string().regex(/^\d{10}$/, 'Choose from the list');

/** One option in a PSGC dropdown. */
export const psgcAreaSchema = z.object({ code: z.string(), name: z.string() });
export type PsgcArea = z.infer<typeof psgcAreaSchema>;

export const psgcListSchema = z.object({ items: z.array(psgcAreaSchema) });

/**
 * GET /psgc/regions/:code/provinces. `hasIndependentCities`: the region also has cities that belong
 * to no province (all of NCR, City of Isabela, City of Cotabato); they are listed with `province=none`.
 */
export const psgcProvincesSchema = z.object({
  items: z.array(psgcAreaSchema),
  hasIndependentCities: z.boolean(),
});
export type PsgcProvinces = z.infer<typeof psgcProvincesSchema>;

/** The value of the province dropdown for a city that belongs to no province. */
export const PSGC_NO_PROVINCE = 'none';

export const psgcCitiesQuerySchema = z.object({
  province: z.union([psgcCode, z.literal(PSGC_NO_PROVINCE)]),
});

export const addressInputSchema = z.object({
  recipient_name: fullNameSchema,
  mobile: phMobileSchema,
  region_code: psgcCode,
  /** Null for a city with no province (NCR and the independent cities). */
  province_code: psgcCode.nullable(),
  city_code: psgcCode,
  barangay_code: psgcCode,
  street_line: z
    .string()
    .trim()
    .min(3, 'Enter the house number, street and building')
    .max(200, 'Too long'),
  /** Optional; an empty string is stored as null. */
  postal_code: z
    .string()
    .trim()
    .regex(/^(\d{4})?$/, 'Postal codes have 4 digits')
    .nullish()
    .transform((v) => v || null),
});
export type AddressInput = z.infer<typeof addressInputSchema>;

/** POST /me/addresses and PATCH /me/addresses/:id. */
export const saveAddressSchema = addressInputSchema.extend({
  make_default: z.boolean().default(false),
});
export type SaveAddressInput = z.infer<typeof saveAddressSchema>;

export const addressSchema = z.object({
  id: z.string(),
  recipient_name: z.string(),
  mobile: z.string(),
  region_code: z.string(),
  region_name: z.string(),
  province_code: z.string().nullable(),
  province_name: z.string().nullable(),
  city_code: z.string(),
  city_name: z.string(),
  barangay_code: z.string(),
  barangay_name: z.string(),
  street_line: z.string(),
  postal_code: z.string().nullable(),
  is_default: z.boolean(),
});
export type Address = z.infer<typeof addressSchema>;

export const addressesResponseSchema = z.object({ addresses: z.array(addressSchema) });
export const addressResponseSchema = z.object({ address: addressSchema });

/** One line for display: "123 Sample St., Bel-Air, City of Makati, NCR 1209". */
export function formatAddress(
  a: Pick<
    Address,
    'street_line' | 'barangay_name' | 'city_name' | 'province_name' | 'region_name' | 'postal_code'
  >,
): string {
  const tail = [a.province_name ?? a.region_name, a.postal_code].filter(Boolean).join(' ');
  return [a.street_line, a.barangay_name, a.city_name, tail].filter(Boolean).join(', ');
}
