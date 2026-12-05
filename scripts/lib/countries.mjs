import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ROOT } from './paths.mjs';

/**
 * Territories Natural Earth gives no ISO3 code. Some sources publish them under
 * their own codes. These mappings are OFF until the project owner decides per
 * source (see scripts/SOURCES.md, "Non-ISO territories"). To enable one, set
 * enabled: true; the build then joins that source's code to the territory.
 */
export const NON_ISO_ALIASES = {
  KOS: { enabled: false, owid: 'OWID_KOS', worldbank: 'XKX', who: null },
  CYN: { enabled: false, owid: null, worldbank: null, who: null },
  SOL: { enabled: false, owid: null, worldbank: null, who: null },
};

/**
 * Display names for ids that appear in a source without a name from any
 * source (WHO's API gives codes only). Labels only, not data.
 */
export const NAME_OVERRIDES = { COK: 'Cook Islands' };

/** Countries from the built Natural Earth layer: [{ iso3, isIso, name }] */
export async function loadCountryList() {
  const fc = JSON.parse(await readFile(resolve(ROOT, 'public/data/countries.geojson'), 'utf8'));
  return fc.features.map((f) => ({ iso3: f.properties.iso3, isIso: f.properties.isIso, name: f.properties.name }));
}

/**
 * Returns a function mapping a source's country code to our country id, or null.
 * Any 3-letter uppercase code is kept, including small states with no polygon
 * at 1:110m, so the country panel and list view can still show them. Callers
 * must already have filtered out regional aggregates; how depends on the source.
 * Non-ISO territories map only through enabled NON_ISO_ALIASES.
 * @param {'owid'|'worldbank'|'who'} source
 */
export function makeCodeMapper(source) {
  const alias = new Map();
  for (const [id, a] of Object.entries(NON_ISO_ALIASES)) if (a.enabled && a[source]) alias.set(a[source], id);
  return (code) => alias.get(code) ?? (/^[A-Z]{3}$/.test(code) ? code : null);
}

/** Set of country ids that have a polygon on the globe. */
export async function loadGlobeIds() {
  return new Set((await loadCountryList()).map((c) => c.iso3));
}
