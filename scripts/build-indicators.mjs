#!/usr/bin/env node
// Builds the choropleth indicator layers as static JSON:
//   public/data/indicators/<id>.json  and  public/data/indicators/index.json
//
// Each source is fetched and validated first; if ANY source fails or returns
// suspiciously little data, nothing is written and the script exits non-zero.
// Endpoints, verification dates and licences: scripts/SOURCES.md.
//
// Usage: node scripts/build-indicators.mjs

import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fetchJson, fetchText } from './lib/http.mjs';
import { parseCsv } from './lib/csv.mjs';
import { makeCodeMapper, loadGlobeIds, loadCountryList, NAME_OVERRIDES } from './lib/countries.mjs';
import { DATA_DIR } from './lib/paths.mjs';

const OUT_DIR = resolve(DATA_DIR, 'indicators');
const RETRIEVED = new Date().toISOString().slice(0, 10);
const MIN_COUNTRIES = 100; // below this we assume the source shape changed
const GLOBE_IDS = await loadGlobeIds();
/** Country names seen in sources, for countries without a globe polygon. */
const NAMES = new Map();

/** Keep the latest year per country. rows: [{ id, year, value, ...extra }] */
function latestPerCountry(rows) {
  const out = {};
  for (const r of rows) if (!out[r.id] || out[r.id].year < r.year) out[r.id] = r;
  return out;
}

function finalise(def, latest) {
  const values = {};
  for (const [id, r] of Object.entries(latest).sort(([a], [b]) => a.localeCompare(b))) {
    const { id: _id, ...rest } = r;
    values[id] = { ...rest, source: def.source.short, sourceUrl: def.source.url };
  }
  const n = Object.keys(values).length;
  if (n < MIN_COUNTRIES) throw new Error(`${def.id}: only ${n} countries matched (expected ≥ ${MIN_COUNTRIES}); source shape may have changed`);
  const years = Object.values(values).map((v) => v.year);
  const noPolygon = Object.keys(values).filter((id) => !GLOBE_IDS.has(id));
  return {
    ...def,
    source: { ...def.source, retrieved: RETRIEVED },
    coverage: { countries: n, onGlobe: n - noPolygon.length, noPolygon, minYear: Math.min(...years), maxYear: Math.max(...years) },
    values,
  };
}

// ── 1. WHO: lifetime intimate partner violence (SDG 5.2.1) ─────────────────
async function whoIpvLifetime() {
  const endpoint = 'https://ghoapi.azureedge.net/api/SDGIPVLT';
  const def = {
    id: 'ipv-lifetime',
    title: 'Lifetime intimate partner violence',
    description:
      'Share of ever-partnered women and girls aged 15–49 who have been subjected to physical and/or sexual violence by a current or former intimate partner in their lifetime. Modelled WHO estimates with 95% uncertainty intervals.',
    unit: '%',
    kind: 'percent',
    higherIsWorse: true,
    contentNote: true,
    source: {
      short: 'WHO Global Health Observatory (SDGIPVLT)',
      publisher: 'World Health Organization',
      url: 'https://www.who.int/data/gho',
      endpoint,
      licence: 'WHO dataset terms: free to use and display for public health purposes, not commercially, with attribution',
    },
  };
  const json = await fetchJson(endpoint);
  if (!Array.isArray(json?.value)) throw new Error('WHO: response has no value[] array');
  const map = makeCodeMapper('who');
  const rows = json.value
    .filter((r) => r.SpatialDimType === 'COUNTRY' && r.Dim1 === 'SEX_FMLE' && r.Dim2 === 'AGEGROUP_YEARS15-49' && r.NumericValue != null)
    .map((r) => ({ id: map(r.SpatialDim), year: Number(r.TimeDim), value: r.NumericValue, low: r.Low ?? null, high: r.High ?? null }))
    .filter((r) => r.id);
  return finalise(def, latestPerCountry(rows));
}

// ── OWID grapher CSV helper ─────────────────────────────────────────────────
async function owidLatest(slug, column, parse) {
  const csvUrl = `https://ourworldindata.org/grapher/${slug}.csv?useColumnShortNames=true`;
  const metaUrl = `https://ourworldindata.org/grapher/${slug}.metadata.json`;
  const [csv, meta] = await Promise.all([fetchText(csvUrl), fetchJson(metaUrl)]);
  const rows = parseCsv(csv);
  if (!rows.length || !(column in rows[0])) throw new Error(`OWID ${slug}: column ${column} missing`);
  const map = makeCodeMapper('owid');
  const parsed = rows
    .map((r) => {
      const id = map(r.code);
      if (id && r.entity && !NAMES.has(id)) NAMES.set(id, r.entity);
      return { id, year: Number(r.year), value: parse(r[column]) };
    })
    .filter((r) => r.id && r.value !== null && Number.isFinite(r.year));
  const col = Object.values(meta.columns ?? {})[0] ?? {};
  return { latest: latestPerCountry(parsed), csvUrl, chart: meta.chart ?? {}, col };
}

// ── 2. OWID: domestic-violence legislation (from World Bank WBL) ────────────
async function owidDvLegislation() {
  const slug = 'legislation-domestic-violence';
  const { latest, csvUrl, chart, col } = await owidLatest(slug, 'sg_leg_dvaw', (v) =>
    v === 'Yes' ? 1 : v === 'No' ? 0 : null,
  );
  return finalise(
    {
      id: 'dv-legislation',
      title: 'Law specifically on domestic violence',
      description: chart.subtitle ?? col.descriptionShort ?? '',
      note: chart.note ?? null,
      unit: '',
      kind: 'boolean',
      higherIsWorse: false,
      contentNote: true,
      source: {
        short: col.citationShort ?? chart.citation ?? 'Our World in Data',
        publisher: 'Our World in Data, based on World Bank Women, Business and the Law',
        url: chart.originalChartUrl ?? `https://ourworldindata.org/grapher/${slug}`,
        endpoint: csvUrl,
        licence: 'CC BY 4.0 (World Bank indicator SG.LEG.DVAW; processing by Our World in Data, CC BY 4.0)',
      },
    },
    latest,
  );
}

// ── 3. OWID: women in parliament (IPU via World Bank) ───────────────────────
async function owidParliament() {
  const slug = 'share-of-women-in-parliament-ipu';
  const { latest, csvUrl, chart, col } = await owidLatest(slug, 'sg_gen_parl_zs', (v) =>
    v === '' ? null : Number(v),
  );
  for (const r of Object.values(latest)) r.value = Math.round(r.value * 10) / 10;
  return finalise(
    {
      id: 'women-in-parliament',
      title: 'Women in parliament',
      description: chart.subtitle ?? 'Percentage of seats in the lower or single chamber held by women.',
      unit: '%',
      kind: 'percent',
      higherIsWorse: false,
      contentNote: false,
      source: {
        short: col.citationShort ?? chart.citation ?? 'Our World in Data',
        publisher: 'Our World in Data, based on Inter-Parliamentary Union data via the World Bank',
        url: chart.originalChartUrl ?? `https://ourworldindata.org/grapher/${slug}`,
        endpoint: csvUrl,
        licence: 'CC BY 4.0 (World Bank indicator SG.GEN.PARL.ZS, from the Inter-Parliamentary Union; processing by Our World in Data, CC BY 4.0)',
      },
    },
    latest,
  );
}

// ── 4. World Bank: Women, Business and the Law — Legal Framework Index ──────
async function worldBankWbl() {
  const indicator = 'GD_WBL_OVL_LAW';
  const endpoint = `https://api.worldbank.org/v2/country/all/indicator/${indicator}?format=json&per_page=20000&source=2`;
  const countriesUrl = 'https://api.worldbank.org/v2/country?format=json&per_page=400';
  const [data, countries] = await Promise.all([fetchJson(endpoint), fetchJson(countriesUrl)]);
  if (!Array.isArray(data?.[1])) throw new Error(`World Bank ${indicator}: unexpected response ${JSON.stringify(data).slice(0, 200)}`);
  if (!Array.isArray(countries?.[1])) throw new Error('World Bank country list: unexpected response');
  // Drop regional/income aggregates (they share the 3-letter code space).
  const economyList = countries[1].filter((c) => c.region?.value !== 'Aggregates');
  const economies = new Set(economyList.map((c) => c.id));
  for (const c of economyList) if (!NAMES.has(c.id)) NAMES.set(c.id, c.name);
  const map = makeCodeMapper('worldbank');
  const rows = data[1]
    .filter((r) => r.value != null && economies.has(r.countryiso3code))
    .map((r) => ({ id: map(r.countryiso3code), year: Number(r.date), value: r.value }))
    .filter((r) => r.id);
  return finalise(
    {
      id: 'wbl-legal-index',
      title: 'Women, Business and the Law: legal framework',
      description:
        'World Bank Women, Business and the Law Legal Framework Index (0–100): how far laws give women equal economic rights across areas such as safety, mobility, work, pay, marriage, parenthood, childcare, entrepreneurship, assets and pensions. Uses the 2024+ methodology; not comparable with the older WBL index (SG.LAW.INDX).',
      unit: '/100',
      kind: 'score',
      higherIsWorse: false,
      contentNote: false,
      source: {
        short: `World Bank — Women, Business and the Law (${indicator})`,
        publisher: 'World Bank',
        url: 'https://wbl.worldbank.org/en/wbl-data',
        endpoint,
        citation: "World Bank. 2026. 'Women, Business and the Law' [dataset]. Washington, DC: World Bank. https://doi.org/10.57966/gtdw-yp27",
        licence: 'CC BY 4.0 (World Bank indicator GD_WBL_OVL_LAW)',
      },
    },
    latest(rows),
  );
  function latest(r) { return latestPerCountry(r); }
}

const builders = { whoIpvLifetime, owidDvLegislation, owidParliament, worldBankWbl };

const results = [];
for (const [name, build] of Object.entries(builders)) {
  try {
    const layer = await build();
    const c = layer.coverage;
    console.log(`✓ ${layer.id}: ${c.countries} countries (${c.onGlobe} on globe), ${c.minYear}–${c.maxYear}`);
    results.push(layer);
  } catch (e) {
    console.error(`✗ ${name} failed: ${e.message}`);
    console.error('Nothing written. Fix the source (or update SOURCES.md) and re-run.');
    process.exit(1);
  }
}

await mkdir(OUT_DIR, { recursive: true });
for (const layer of results) await writeFile(resolve(OUT_DIR, `${layer.id}.json`), JSON.stringify(layer));
await writeFile(
  resolve(OUT_DIR, 'index.json'),
  JSON.stringify(
    results.map(({ values: _v, ...meta }) => meta),
    null,
    2,
  ),
);
// Names for every country id used: Natural Earth first, then source names.
const names = {};
for (const c of await loadCountryList()) names[c.iso3] = c.name;
for (const layer of results) for (const id of Object.keys(layer.values)) if (!names[id]) names[id] = NAME_OVERRIDES[id] ?? NAMES.get(id) ?? id;
await writeFile(resolve(DATA_DIR, 'country-names.json'), JSON.stringify(Object.fromEntries(Object.entries(names).sort())));
console.log(`Wrote ${results.length} layers to ${OUT_DIR}`);
const unnamed = Object.entries(names).filter(([k, v]) => k === v).map(([k]) => k);
if (unnamed.length) console.warn(`Countries with no name from any source: ${unnamed.join(', ')}`);
