#!/usr/bin/env node
// Downloads Natural Earth 110m Admin 0 countries, slims properties to what the
// app needs, rounds coordinates, and writes public/data/countries.geojson.
// Endpoint and licence are recorded in scripts/SOURCES.md.
//
// Usage: node scripts/build-countries.mjs

import { writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE_URL =
  'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_110m_admin_0_countries.geojson';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outFile = resolve(root, 'public/data/countries.geojson');

const round = (n) => Math.round(n * 1e3) / 1e3;
const roundCoords = (c) => (typeof c[0] === 'number' ? c.map(round) : c.map(roundCoords));

const res = await fetch(SOURCE_URL);
if (!res.ok) {
  console.error(`Natural Earth fetch failed: HTTP ${res.status} ${SOURCE_URL}`);
  process.exit(1);
}
const src = await res.json();
if (src?.type !== 'FeatureCollection' || !Array.isArray(src.features) || src.features.length < 150) {
  console.error('Natural Earth response did not look like the expected FeatureCollection; aborting.');
  process.exit(1);
}

const seen = new Set();
const features = src.features.map((f) => {
  const p = f.properties;
  // ISO_A3 is "-99" for France and Norway in NE; ISO_A3_EH fixes those.
  // A few disputed/partially recognised territories have no ISO code at all —
  // keep NE's own ADM0_A3 for them and flag as non-ISO so data joins never match by accident.
  const isoEh = p.ISO_A3_EH;
  const hasIso = typeof isoEh === 'string' && /^[A-Z]{3}$/.test(isoEh);
  const id = hasIso ? isoEh : p.ADM0_A3;
  if (seen.has(id)) throw new Error(`Duplicate country id ${id}`);
  seen.add(id);
  return {
    type: 'Feature',
    id,
    properties: {
      iso3: id,
      isIso: hasIso,
      name: p.NAME,
      nameLong: p.NAME_LONG,
      labelLat: p.LABEL_Y,
      labelLng: p.LABEL_X,
    },
    geometry: { type: f.geometry.type, coordinates: roundCoords(f.geometry.coordinates) },
  };
});

await mkdir(dirname(outFile), { recursive: true });
await writeFile(
  outFile,
  JSON.stringify({
    type: 'FeatureCollection',
    source: { name: 'Natural Earth 1:110m Admin 0 – Countries', version: '5.1.2', url: SOURCE_URL, licence: 'Public domain' },
    features,
  }),
);
const nonIso = features.filter((f) => !f.properties.isIso).map((f) => `${f.properties.name} (${f.id})`);
console.log(`Wrote ${features.length} countries to ${outFile}`);
console.log(`Non-ISO territories (won't join to ISO3 datasets): ${nonIso.join(', ') || 'none'}`);
