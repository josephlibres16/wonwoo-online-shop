// Builds apps/api/src/lib/psgc/psgc.json, the Philippine Standard Geographic Code (PSGC) dataset the
// API uses for the address dropdowns and to validate addresses.
//
// Source: the PSGC API (https://psgc.gitlab.io/api), a free mirror of the Philippine Statistics
// Authority's PSGC publication. Codes are the 10-digit PSGC codes.
//
// Usage (from the repo root): node scripts/build-psgc.mjs
// Optional: node scripts/build-psgc.mjs <folder> to read regions.json, provinces.json,
// cities-municipalities.json and barangays.json from a folder instead of downloading them.
//
// Output (compact, sorted by name):
//   regions:   [code, name]
//   provinces: [code, name, regionCode]
//   cities:    [code, name, regionCode, provinceCode | null]   (null: NCR cities, independent cities)
//   barangays: { cityCode: [[code, name], ...] }               (Manila's districts rolled up to Manila)
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const API = 'https://psgc.gitlab.io/api';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'apps/api/src/lib/psgc/psgc.json');
const localDir = process.argv[2];

async function load(name) {
  if (localDir) return JSON.parse(await readFile(join(localDir, `${name}.json`), 'utf8'));
  const res = await fetch(`${API}/${name}/`);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  return res.json();
}

const [regions, provinces, cities, barangays] = await Promise.all(
  ['regions', 'provinces', 'cities-municipalities', 'barangays'].map(load),
);

// The API's relations use 9-digit codes; the output uses the 10-digit codes throughout.
const ten = new Map();
for (const list of [regions, provinces, cities])
  for (const x of list) ten.set(x.code, x.psgc10DigitCode);
const to10 = (code) => {
  const v = ten.get(code);
  if (!v) throw new Error(`Unknown PSGC code ${code}`);
  return v;
};
const byName = (a, b) => a[1].localeCompare(b[1], 'en');

const outRegions = regions
  .map((r) => [
    r.psgc10DigitCode,
    r.regionName && r.regionName !== r.name ? `${r.name} (${r.regionName})` : r.name,
  ])
  .sort((a, b) => a[0].localeCompare(b[0]));
const outProvinces = provinces
  .map((p) => [p.psgc10DigitCode, p.name, to10(p.regionCode)])
  .sort(byName);
const outCities = cities
  .map((c) => [
    c.psgc10DigitCode,
    c.name,
    to10(c.regionCode),
    c.provinceCode ? to10(c.provinceCode) : null,
  ])
  .sort(byName);

const outBarangays = {};
let count = 0;
for (const b of barangays) {
  const parent = b.cityCode || b.municipalityCode;
  if (!parent) throw new Error(`Barangay ${b.code} has no city or municipality`);
  (outBarangays[to10(parent)] ??= []).push([b.psgc10DigitCode, b.name]);
  count += 1;
}
for (const list of Object.values(outBarangays)) list.sort(byName);

const data = {
  source: `${API} (PSA PSGC), built ${new Date().toISOString().slice(0, 10)}`,
  regions: outRegions,
  provinces: outProvinces,
  cities: outCities,
  barangays: outBarangays,
};
await mkdir(dirname(out), { recursive: true });
await writeFile(out, JSON.stringify(data));
console.log(
  `PSGC: ${outRegions.length} regions, ${outProvinces.length} provinces, ${outCities.length} cities/municipalities, ${count} barangays -> ${out}`,
);
