#!/usr/bin/env node
// Builds the "notable women" points layer from Wikidata (CC0):
//   public/data/notable-women.json
//
// Pipeline per country:
//   1. Candidates: two SPARQL queries on QLever (fast full-graph joins; falls
//      back to the Wikidata Query Service). Pool A = most-linked women born in
//      the country; pool B = most-linked women born there with NO English
//      Wikipedia article. Both require ≥1 Wikipedia article in any language.
//   2. Selection: scripts/lib/select-women.mjs balances prominence against
//      occupation diversity, non-English coverage and era spread (~30/country).
//   3. Details: names, descriptions, occupation/place labels and Wikipedia
//      links for the chosen women come live from query.wikidata.org.
//
// Endpoints and licence: scripts/SOURCES.md.
//
// Usage:
//   node scripts/build-notable-women.mjs                 # all countries
//   node scripts/build-notable-women.mjs --only=ISL,NGA  # subset (writes to a .partial file)
//   node scripts/build-notable-women.mjs --fresh         # ignore the per-country cache
//
// Each country's result is cached in scripts/.cache/women/ (gitignored), so an
// interrupted run resumes where it stopped.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fetchJson, sleep } from './lib/http.mjs';
import { applyLeaveOut, parseLeaveOut } from './lib/leave-out.mjs';
import { loadCountryList } from './lib/countries.mjs';
import { selectWomen } from './lib/select-women.mjs';
import { DATA_DIR, ROOT } from './lib/paths.mjs';

const QLEVER = 'https://qlever.cs.uni-freiburg.de/api/wikidata';
const WDQS = 'https://query.wikidata.org/sparql';
const WD_API = 'https://www.wikidata.org/w/api.php';
const TARGET_PER_COUNTRY = 30;
const POOL_SIZE = 150;
const MAX_WIKI_LINKS = 4;
const CACHE_DIR = resolve(ROOT, 'scripts/.cache/women');
const CACHE_MAX_AGE_MS = 6 * 24 * 3600 * 1000; // reuse a country result for 6 days (resumable runs)
const QLEVER_GAP_MS = 1500;
const RETRY_ROUNDS = 2; // extra passes over countries that failed (rate limits are usually transient)
const RETRY_COOLDOWN_MS = 5 * 60_000;
// Editorial exclusion for the AUTOMATED seed only (curators can still add anyone):
// adult-industry performer occupations. Without this, the "no English
// Wikipedia article" pool for several countries is dominated by performers whose
// English articles were deleted for notability. Remove entries to opt back in.
const EXCLUDED_OCCUPATIONS = {
  Q488111: 'pornographic film actor',
  Q1079215: 'AV actress',
  Q1027930: 'webcam model',
  Q17456089: 'pornographic film director',
  Q17456111: 'pornographic film producer',
};
const FEMALE = ['wd:Q6581072', 'wd:Q1052281']; // female, trans woman

const PREFIXES = `PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX wikibase: <http://wikiba.se/ontology#>
PREFIX schema: <http://schema.org/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX bd: <http://www.bigdata.com/rdf#>
`;

const onlyArg = process.argv.find((a) => a.startsWith('--only='));
const FRESH = process.argv.includes('--fresh');
const ONLY = onlyArg ? new Set(onlyArg.slice(7).split(',').map((s) => s.trim().toUpperCase())) : null;

const qid = (iri) => iri.slice(iri.lastIndexOf('/') + 1);
const yearOf = (lit) => {
  if (!lit) return null;
  const m = /^(-?\d+)-/.exec(lit);
  return m ? Number(m[1]) : null;
};
const parsePoint = (wkt) => {
  const m = /POINT\(\s*(-?[\d.]+)\s+(-?[\d.]+)\s*\)/i.exec(wkt ?? '');
  return m ? { lng: Math.round(Number(m[1]) * 1e3) / 1e3, lat: Math.round(Number(m[2]) * 1e3) / 1e3 } : null;
};

async function sparql(endpoint, query, timeoutMs = 90_000, retry = { retries: 2, backoffMs: 3000 }) {
  const json = await fetchJson(endpoint, {
    method: 'POST',
    headers: { Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ query }),
    timeoutMs,
    ...retry,
  });
  if (!Array.isArray(json?.results?.bindings)) throw new Error(`Unexpected SPARQL response from ${endpoint}`);
  return json.results.bindings;
}

// ── 1. Candidates ───────────────────────────────────────────────────────────
function candidateQuery(iso3, noEnglish, forWdqs) {
  // WDQS's optimiser picks a terrible join order here; force the written order.
  const hint = forWdqs ? 'hint:Query hint:optimizer "None" .' : '';
  const noEn = noEnglish
    ? 'MINUS { ?en schema:about ?woman ; schema:isPartOf <https://en.wikipedia.org/> . }'
    : '';
  return `${PREFIXES}${forWdqs ? 'PREFIX hint: <http://www.bigdata.com/queryHints#>\n' : ''}
SELECT ?woman ?sitelinks ?bp ?country ?hasEn (SAMPLE(?coord) AS ?c) (MIN(?birth) AS ?b) (MAX(?death) AS ?d)
       (GROUP_CONCAT(DISTINCT STR(?occ); separator="|") AS ?occs) WHERE {
  { SELECT ?woman ?sitelinks (SAMPLE(?place) AS ?bp) (SAMPLE(?ctry) AS ?country) WHERE {
      ${hint}
      ?ctry wdt:P298 "${iso3}" .
      ?place wdt:P17 ?ctry .
      ?woman wdt:P19 ?place ; wdt:P31 wd:Q5 ; wikibase:sitelinks ?sitelinks .
      VALUES ?g { ${FEMALE.join(' ')} } ?woman wdt:P21 ?g .
      FILTER EXISTS { ?a schema:about ?woman ; schema:isPartOf ?w . ?w wikibase:wikiGroup "wikipedia" . }
      MINUS { VALUES ?ex { ${Object.keys(EXCLUDED_OCCUPATIONS).map((q) => `wd:${q}`).join(' ')} } ?woman wdt:P106 ?ex . }
      ${noEn}
    } GROUP BY ?woman ?sitelinks ORDER BY DESC(?sitelinks) LIMIT ${POOL_SIZE} }
  ?bp wdt:P625 ?coord .
  OPTIONAL { ?woman wdt:P569 ?birth }
  OPTIONAL { ?woman wdt:P570 ?death }
  OPTIONAL { ?woman wdt:P106 ?occ }
  OPTIONAL { ?en2 schema:about ?woman ; schema:isPartOf <https://en.wikipedia.org/> . }
  BIND(BOUND(?en2) AS ?hasEn)
} GROUP BY ?woman ?sitelinks ?bp ?country ?hasEn`;
}

async function fetchCandidates(iso3) {
  const run = async (noEnglish) => {
    try {
      return { rows: await sparql(QLEVER, candidateQuery(iso3, noEnglish, false), 120_000, { retries: 5, backoffMs: 15_000 }), endpoint: 'qlever' };
    } catch (e) {
      console.warn(`  QLever failed for ${iso3} (${e.message}); trying WDQS`);
      return { rows: await sparql(WDQS, candidateQuery(iso3, noEnglish, true), 90_000), endpoint: 'wdqs' };
    }
  };
  const a = await run(false);
  await sleep(QLEVER_GAP_MS);
  const b = await run(true);
  const toCandidate = (r) => {
    const point = parsePoint(r.c?.value);
    if (!point) return null;
    return {
      id: qid(r.woman.value),
      sitelinks: Number(r.sitelinks.value),
      hasEn: r.hasEn?.value === 'true' || r.hasEn?.value === '1',
      occs: (r.occs?.value ?? '').split('|').filter(Boolean).map(qid),
      birthYear: yearOf(r.b?.value),
      deathYear: yearOf(r.d?.value),
      place: qid(r.bp.value),
      placeIsCountry: r.bp.value === r.country?.value,
      ...point,
    };
  };
  const candidates = [...a.rows, ...b.rows].map(toCandidate).filter(Boolean);
  return { candidates, endpoints: [...new Set([a.endpoint, b.endpoint])] };
}

// ── 3. Details (live WDQS) ──────────────────────────────────────────────────
async function fetchCountryLanguages() {
  const rows = await sparql(
    WDQS,
    `${PREFIXES}SELECT ?iso (GROUP_CONCAT(DISTINCT ?code; separator="|") AS ?codes) WHERE {
      ?c wdt:P298 ?iso ; wdt:P37 ?lang . ?lang wdt:P424 ?code .
    } GROUP BY ?iso`,
  );
  return new Map(rows.map((r) => [r.iso.value, r.codes.value.split('|')]));
}

async function fetchLabels(ids, langs) {
  const values = ids.map((id) => `wd:${id}`).join(' ');
  const langList = ['en', 'mul', ...langs].map((l) => `"${l}"`).join(',');
  const rows = await sparql(
    WDQS,
    `${PREFIXES}SELECT ?item ?label ?ll ?desc ?dl WHERE {
      VALUES ?item { ${values} }
      { ?item rdfs:label ?label . BIND(LANG(?label) AS ?ll) FILTER(?ll IN (${langList})) }
      UNION
      { ?item schema:description ?desc . BIND(LANG(?desc) AS ?dl) FILTER(?dl IN (${langList})) }
    }`,
  );
  const pref = ['en', 'mul', ...langs];
  const rank = (l) => { const i = pref.indexOf(l); return i < 0 ? 99 : i; };
  const out = new Map();
  for (const r of rows) {
    const id = qid(r.item.value);
    const e = out.get(id) ?? {};
    if (r.label && (!e.label || rank(r.ll.value) < rank(e.labelLang))) { e.label = r.label.value; e.labelLang = r.ll.value; }
    if (r.desc && (!e.desc || rank(r.dl.value) < rank(e.descLang))) { e.desc = r.desc.value; e.descLang = r.dl.value; }
    out.set(id, e);
  }
  // Anything still unnamed: take any label at all.
  const missing = ids.filter((id) => !out.get(id)?.label);
  if (missing.length) {
    const any = await sparql(
      WDQS,
      `${PREFIXES}SELECT ?item (SAMPLE(?l) AS ?label) (SAMPLE(LANG(?l)) AS ?ll) WHERE {
        VALUES ?item { ${missing.map((id) => `wd:${id}`).join(' ')} } ?item rdfs:label ?l .
      } GROUP BY ?item`,
    );
    for (const r of any) {
      const id = qid(r.item.value);
      out.set(id, { ...out.get(id), label: r.label.value, labelLang: r.ll?.value ?? null });
    }
  }
  return out;
}

// Wikipedia links via the Wikidata API (the equivalent SPARQL query 502s on WDQS).
async function fetchArticles(ids) {
  const out = new Map();
  for (let k = 0; k < ids.length; k += 50) {
    const batch = ids.slice(k, k + 50);
    const url = `${WD_API}?action=wbgetentities&ids=${batch.join('|')}&props=sitelinks/urls&format=json&formatversion=2`;
    const json = await fetchJson(url, { retries: 3 });
    if (!json?.entities) throw new Error('wbgetentities: no entities in response');
    for (const [id, e] of Object.entries(json.entities)) {
      const links = [];
      for (const s of Object.values(e.sitelinks ?? {})) {
        const m = /^https:\/\/([a-z0-9-]+)\.wikipedia\.org\//.exec(s.url ?? '');
        if (m) links.push({ lang: m[1], title: s.title, url: s.url });
      }
      out.set(id, links);
    }
    if (k + 50 < ids.length) await sleep(300);
  }
  return out;
}

function pickArticles(articles, countryLangs) {
  if (!articles?.length) return [];
  const wanted = ['en', ...countryLangs];
  const preferred = articles
    .filter((a) => wanted.includes(a.lang))
    .sort((a, b) => wanted.indexOf(a.lang) - wanted.indexOf(b.lang));
  const rest = articles.filter((a) => !wanted.includes(a.lang)).sort((a, b) => a.lang.localeCompare(b.lang));
  const picked = preferred.length ? preferred : rest;
  return picked.slice(0, MAX_WIKI_LINKS);
}

const LEAVE_OUT = parseLeaveOut(process.env.EXCLUDED_WOMEN);
console.log(`${LEAVE_OUT.size} on the leave-out list.`);

// ── Main ────────────────────────────────────────────────────────────────────
const countryNames = JSON.parse(await readFile(resolve(DATA_DIR, 'country-names.json'), 'utf8').catch(() => '{}'));
const globe = await loadCountryList();
const isoIds = new Set([...globe.filter((c) => c.isIso).map((c) => c.iso3), ...Object.keys(countryNames)]);
const targets = [...isoIds].filter((id) => /^[A-Z]{3}$/.test(id) && (!ONLY || ONLY.has(id))).sort();
if (!targets.length) { console.error('No countries to process.'); process.exit(1); }

console.log(`Fetching official languages…`);
const countryLangs = await fetchCountryLanguages();

const women = [];
const perCountry = {};
const started = Date.now();

// Fetches, selects and caches one country. Throws on any endpoint failure,
// leaving `women` untouched for that country.
async function processCountry(iso3) {
  const langs = countryLangs.get(iso3) ?? [];
  const cacheFile = resolve(CACHE_DIR, `${iso3}.json`);
  const found = [];
  {
    const { candidates, endpoints } = await fetchCandidates(iso3);
    const chosen = selectWomen(candidates.filter((c) => !LEAVE_OUT.has(c.id)), { target: TARGET_PER_COUNTRY });
    if (chosen.length) {
      const occIds = [...new Set(chosen.flatMap((c) => c.occs))];
      const placeIds = [...new Set(chosen.map((c) => c.place))];
      const labelIds = [...new Set([...chosen.map((c) => c.id), ...occIds, ...placeIds])];
      await sleep(300);
      const labels = new Map();
      for (let k = 0; k < labelIds.length; k += 200) {
        for (const [id, v] of await fetchLabels(labelIds.slice(k, k + 200), langs)) labels.set(id, v);
      }
      await sleep(300);
      const articles = await fetchArticles(chosen.map((c) => c.id));
      for (const c of chosen) {
        const wiki = pickArticles(articles.get(c.id), langs);
        if (!wiki.length) continue; // article removed since the snapshot
        const l = labels.get(c.id) ?? {};
        found.push({
          id: c.id,
          name: l.label ?? c.id,
          nameLang: l.labelLang ?? null,
          description: l.desc ?? null,
          born: c.birthYear,
          died: c.deathYear,
          iso3,
          place: c.placeIsCountry ? null : (labels.get(c.place)?.label ?? null),
          lat: c.lat,
          lng: c.lng,
          // Birthplace recorded only as the country: point is the country's centroid.
          approxLocation: c.placeIsCountry,
          occupations: c.occs.map((o) => labels.get(o)?.label).filter(Boolean).slice(0, 4),
          wikipedia: wiki,
          hasEnglishWikipedia: c.hasEn,
          sitelinks: c.sitelinks,
          curated: false,
        });
      }
    }
    const stats = {
      candidates: new Set(candidates.map((c) => c.id)).size,
      selected: found.length,
      withoutEnglishWikipedia: found.filter((w) => !w.hasEnglishWikipedia).length,
      endpoints,
    };
    await mkdir(CACHE_DIR, { recursive: true });
    await writeFile(cacheFile, JSON.stringify({ at: new Date().toISOString(), stats, women: found }));
    women.push(...found);
    perCountry[iso3] = stats;
    return stats;
  }
}

// First pass: a country that fails (usually rate limiting) is deferred, not fatal.
let failed = [];
for (const [i, iso3] of targets.entries()) {
  if (!FRESH) {
    const cacheFile = resolve(CACHE_DIR, `${iso3}.json`);
    const cached = await readFile(cacheFile, 'utf8').then(JSON.parse).catch(() => null);
    if (cached && Date.now() - Date.parse(cached.at) < CACHE_MAX_AGE_MS) {
      women.push(...cached.women);
      perCountry[iso3] = cached.stats;
      console.log(`[${i + 1}/${targets.length}] ${iso3}: ${cached.women.length} (cached ${cached.at.slice(0, 10)})`);
      continue;
    }
  }
  try {
    const s = await processCountry(iso3);
    const eta = Math.round(((Date.now() - started) / (i + 1)) * (targets.length - i - 1) / 1000);
    console.log(`[${i + 1}/${targets.length}] ${iso3}: ${s.selected} selected from ${s.candidates} (${s.withoutEnglishWikipedia} without en.wiki) · ~${eta}s left`);
  } catch (e) {
    console.warn(`  ${iso3} deferred: ${e.message}`);
    failed.push(iso3);
  }
  await sleep(QLEVER_GAP_MS);
}

// Retry rounds after a cool-down. Any country still failing aborts the build.
for (let round = 1; failed.length && round <= RETRY_ROUNDS; round++) {
  console.log(`Retry round ${round}/${RETRY_ROUNDS} for ${failed.join(', ')} after ${RETRY_COOLDOWN_MS / 60_000} min cool-down…`);
  await sleep(RETRY_COOLDOWN_MS);
  const still = [];
  for (const iso3 of failed) {
    try {
      const s = await processCountry(iso3);
      console.log(`  ${iso3}: ${s.selected} selected from ${s.candidates} (retry ${round})`);
    } catch (e) {
      console.warn(`  ${iso3} failed again: ${e.message}`);
      still.push(iso3);
    }
    await sleep(QLEVER_GAP_MS);
  }
  failed = still;
}
if (failed.length) {
  console.error(`✗ Failed after ${RETRY_ROUNDS} retry rounds: ${failed.join(', ')}`);
  console.error('Nothing written. Re-run later (cached countries are reused) or investigate the endpoint.');
  process.exit(1);
}

if (women.length < (ONLY ? 1 : 2000)) {
  console.error(`Only ${women.length} women collected; refusing to write (source shape may have changed).`);
  process.exit(1);
}

// A woman whose birthplace is a region spanning several countries (e.g.
// "Central Asia", "Epirus", or a contested city) is found by each country's
// query. Merge her into ONE record listing every country, with no "primary"
// country chosen: the globe shows one point, and each country's panel lists her.
// A point for a place spanning 3+ countries is a regional centre, so approximate.
const merged = new Map();
for (const { iso3, ...w } of women) {
  const m = merged.get(w.id);
  if (m) { if (!m.countries.includes(iso3)) m.countries.push(iso3); }
  else merged.set(w.id, { ...w, countries: [iso3] });
}
const records = [...merged.values()].map((w) => {
  w.countries.sort();
  if (w.countries.length > 2) { w.approxLocation = true; w.place = w.place ? `${w.place} (region)` : null; }
  return w;
});
const shared = records.filter((w) => w.countries.length > 1).length;

const out = {
  generated: new Date().toISOString(),
  source: {
    name: 'Wikidata',
    licence: 'CC0 1.0 (Wikidata structured data)',
    candidateEndpoint: QLEVER,
    fallbackEndpoint: WDQS,
    detailEndpoints: [WDQS, `${WD_API}?action=wbgetentities`],
    excludedOccupations: EXCLUDED_OCCUPATIONS,
    note: 'Birthplace coordinates are of the recorded place of birth (city/town level), or the country centroid / regional centre where approxLocation is true. countries lists every country whose territory contains the recorded birthplace; most records have one, none is treated as primary. Wikipedia article text is CC BY-SA and is only linked, not copied.',
  },
  perCountry,
  women: records,
};
const outFile = resolve(DATA_DIR, ONLY ? 'notable-women.partial.json' : 'notable-women.json');
// Again here, because a cached country may predate a removal.
await writeFile(outFile, JSON.stringify(applyLeaveOut(out, LEAVE_OUT)));
console.log(`Wrote ${records.length} women (${shared} listed under 2+ countries) across ${Object.values(perCountry).filter((c) => c.selected).length} countries to ${outFile}`);
