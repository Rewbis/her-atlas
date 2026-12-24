# Data sources

This lists every source the build scripts use, with the exact endpoint that was
checked and confirmed to return data. If a source stops responding or changes
shape, its script exits non-zero and writes nothing. The scheduled GitHub Action
then fails and opens no pull request.

| Layer | Script | Output |
|---|---|---|
| Country shapes | `scripts/build-countries.mjs` | `public/data/countries.geojson` |
| Indicators (4) | `scripts/build-indicators.mjs` | `public/data/indicators/*.json`, `public/data/country-names.json` |
| Notable women | `scripts/build-notable-women.mjs` | `public/data/notable-women.json` |

Rebuilt weekly by `.github/workflows/build-data.yml` (Mondays 04:17 UTC, or
manually). Changes arrive as a pull request for review, never straight to `main`.

> **Licence status (checked 2026-12-24).** The World Bank and parliament figures are
> CC BY 4.0. WHO's figures are under WHO's own terms; one question for WHO is marked ⚠️.
> This file records what was checked; it is not legal advice.

---

## Base geography

### Natural Earth — 1:110m Admin 0 Countries

- **Endpoint:** `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_110m_admin_0_countries.geojson`
  (pinned to tag `v5.1.2` so geometry doesn't change under us)
- **Verified:** 2026-12-05. HTTP 200, 838,726 bytes, 177 features.
- **Licence:** Public domain (Natural Earth terms of use).
- **Join key:** `ISO_A3_EH`. Plain `ISO_A3` is `-99` for France and Norway.
- **Small states:** 1:110m has no polygons for about 25 small states (Malta, Singapore,
  Barbados, the Pacific islands and others). The indicator and notable-women files still
  include them, and each layer's `coverage.noPolygon` lists them. They can't be clicked on
  the globe, but the country search and list view reach them.

### Non-ISO territories

`ISO_A3_EH` is `-99` for N. Cyprus (`CYN`), Somaliland (`SOL`) and Kosovo (`KOS`).
These keep Natural Earth's `ADM0_A3` code and are flagged `isIso: false`.

Kosovo appears in the sources under non-standard codes:

| Source | Kosovo code | Present? |
|---|---|---|
| WHO GHO | `XKX` | yes (IPV estimate) |
| World Bank API | `XKX` | yes (WBL index) |
| OWID | `OWID_KOS` | yes (DV legislation) |

**Current behaviour (pending your decision):** `XKX` data is kept as its own entry
(named "Kosovo" via the World Bank), so it appears in the panel and list but **not on
the Kosovo polygon**. `OWID_KOS` is dropped. To join these to the globe polygon, set
`enabled: true` for `KOS` in `NON_ISO_ALIASES` (`scripts/lib/countries.mjs`).
No source covers N. Cyprus or Somaliland.

---

## 1. Lifetime intimate partner violence — WHO

- **Layer id:** `ipv-lifetime`
- **Indicator:** `SDGIPVLT`, "Proportion of ever-partnered women and girls aged 15–49
  years subjected to physical and/or sexual violence by a current or former intimate
  partner in their lifetime" (SDG 5.2.1).
- **Endpoint:** `https://ghoapi.azureedge.net/api/SDGIPVLT` (WHO GHO OData API)
- **Filter:** `SpatialDimType = COUNTRY`, `Dim1 = SEX_FMLE`, `Dim2 = AGEGROUP_YEARS15-49`.
  The same indicator also has an `AGEGROUP_YEARS15PLUS` series, which is *not* used,
  per spec. The older `RHR_IPV` indicator is not used either.
- **Verified:** 2026-12-05. 340 rows, 163 countries for 15–49, all `TimeDim = 2023`.
  These are modelled estimates with 95% uncertainty intervals (`Low`, `High`), which
  are stored as `low` and `high`.
- **Coverage after build:** 163 countries, 144 on the globe.
- **Licence:** WHO's [terms for its data](https://www.who.int/about/policies/publishing/data-policy/terms-and-conditions)
  (read 2026-12-24), not Creative Commons. They allow use, copying, distribution and
  display "for public health purposes", and not to promote a business. They require
  WHO, the dataset title, year, access date and thanks to the countries that supplied
  the data (all on `about.html`), and no WHO logo or suggestion of endorsement.
  Data credited to others is not covered; the
  [indicator page](https://www.who.int/data/gho/data/indicators/indicator-details/GHO/intimate-partner-violence-lifetime)
  credits nobody else.
  ⚠️ **To confirm with gho_info@who.int:** changes beyond minimal styling need WHO's
  written permission. Ask whether this covers colouring a map by value, and offering
  the figures as a JSON file on the site and in the public GitHub repository. If the
  site ever earns money, this layer must be cleared again or removed.

## 2. Domestic-violence legislation — OWID (from World Bank WBL)

- **Layer id:** `dv-legislation`
- **Chart:** https://ourworldindata.org/grapher/legislation-domestic-violence,
  "Is there a law specifically on domestic violence?"
- **Endpoints:**
  - CSV: `https://ourworldindata.org/grapher/legislation-domestic-violence.csv?useColumnShortNames=true`
  - Metadata: `https://ourworldindata.org/grapher/legislation-domestic-violence.metadata.json`
- **Column:** `sg_leg_dvaw` (`Yes`/`No` → stored as `1`/`0`; `kind: boolean`).
- **Verified:** 2026-12-05. 10,449 rows, 1970–2025. Latest year 2025 for all 189 countries.
- **Underlying source:** World Bank *Women, Business and the Law* (2024, 2026), processed
  by OWID. Note that this means **two of the four layers derive from WBL**.
- **Licence:** **CC BY 4.0.** The World Bank's record for this indicator (`SG.LEG.DVAW`)
  says `License_Type: CC BY-4.0`; OWID's processing is also CC BY 4.0. Checked 2026-12-24 at
  `https://api.worldbank.org/v2/sources/2/series/SG.LEG.DVAW/metadata?format=json`.

## 3. Women in parliament — OWID (IPU via World Bank)

- **Layer id:** `women-in-parliament`
- **Chart:** https://ourworldindata.org/grapher/share-of-women-in-parliament-ipu
- **Endpoints:**
  - CSV: `https://ourworldindata.org/grapher/share-of-women-in-parliament-ipu.csv?useColumnShortNames=true`
  - Metadata: `https://ourworldindata.org/grapher/share-of-women-in-parliament-ipu.metadata.json`
  - The old slugs `proportion-of-seats-held-by-women-in-national-parliaments` and
    `seats-held-by-women-in-national-parliaments` 301-redirect here.
- **Column:** `sg_gen_parl_zs` (% of seats in the lower or single chamber).
- **Verified:** 2026-12-05. 5,627 rows, 1997–2025. 193 countries; latest year 2025 for 184,
  older for 9 (stored per country).
- **Not used:** `share-of-women-in-parliament`. Despite the name, that chart is **V-Dem**
  data, not IPU.
- **Underlying source:** IPU monthly ranking (https://data.ipu.org/women-ranking/), via
  World Bank WDI `SG.GEN.PARL.ZS`, processed by OWID.
- **Licence:** **CC BY 4.0.** The World Bank's record for `SG.GEN.PARL.ZS`, which names IPU
  as its source, says `License_Type: CC BY-4.0`; OWID's processing is also CC BY 4.0. Checked
  2026-12-24 at `https://api.worldbank.org/v2/sources/2/series/SG.GEN.PARL.ZS/metadata?format=json`.
  IPU's own site refused automated access, so its terms were not read.

## 4. Women, Business and the Law — Legal Framework Index (World Bank)

- **Layer id:** `wbl-legal-index`
- **Indicator:** `GD_WBL_OVL_LAW`, "WBL: Legal Framework Index (scale 0-100)".
- **Endpoints:**
  - Data: `https://api.worldbank.org/v2/country/all/indicator/GD_WBL_OVL_LAW?format=json&per_page=20000&source=2`
  - Economy list (to drop regional/income aggregates): `https://api.worldbank.org/v2/country?format=json&per_page=400`
- **Verified:** 2026-12-05. Source 2 (WDI) last updated 2026-11-11. 2025 values for 200
  entities including aggregates; 189 economies after filtering.
- **Methodology change:** the classic **WBL Index `SG.LAW.INDX` is archived**. The API
  answers "The indicator was not found. It may have been deleted or archived", including
  with `source=57`. WBL moved to a new framework in 2024 with three pillars: Legal
  Framework, Supportive Framework and Enforcement Perceptions. The **Legal Framework Index**
  is the closest successor. Its values are **not comparable** with the old index. The other
  pillars (`GD_WBL_OVL_SFR`, `GD_WBL_OVL_ENF`) and per-topic scores (e.g.
  `GD_WBL_SAF_LAW_T`, Safety) are available if you want them later.
- **Citation (from WBL):** World Bank. 2026. "Women, Business and the Law" [dataset].
  Washington, DC: World Bank. https://doi.org/10.57966/gtdw-yp27
- **Licence:** **CC BY 4.0.** The World Bank's record for `GD_WBL_OVL_LAW` says
  `License_Type: CC BY-4.0`. Checked 2026-12-24 at
  `https://api.worldbank.org/v2/sources/2/series/GD_WBL_OVL_LAW/metadata?format=json`.
  Credit the World Bank and the dataset, say what was changed, and do not suggest endorsement.

---

## 5. Notable women — Wikidata

- **Licence:** Wikidata structured data is **CC0 1.0**. Wikipedia article text is
  CC BY-SA and is **linked, never copied**.
- **Endpoints:**
  - Candidates: `https://qlever.cs.uni-freiburg.de/api/wikidata` (QLever, University of
    Freiburg). It mirrors Wikidata and is updated regularly, so it can lag the live data
    slightly. It was chosen because the Wikidata Query Service times out (HTTP 504 after
    about 65 s) on the candidate query for large countries such as the USA, even with
    `hint:optimizer "None"`.
  - Candidate fallback: `https://query.wikidata.org/sparql` (WDQS), with the optimizer hint.
    It works for small and medium countries.
  - Official languages, labels and descriptions: `https://query.wikidata.org/sparql` (live)
  - Wikipedia links: `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=…&props=sitelinks/urls&format=json&formatversion=2`.
    The equivalent SPARQL query (`schema:about`/`schema:inLanguage`) returned HTTP 502 on WDQS.
- **Verified:** 2026-12-05 on ISL, NGA, USA and JPN, then the full run. Per-country counts
  are in `notable-women.json` → `perCountry`.
- **Who is included:** humans (`P31=Q5`) with gender female (`Q6581072`) or trans woman
  (`Q1052281`), whose place of birth (`P19`) is in the country (`P17`, truthy, so the
  current country), whose birthplace has coordinates (`P625`), and who have **at least
  one Wikipedia article in any language**.
- **Selection (about 30 per country):** two candidate pools of 150 each, the most-linked
  overall and the most-linked with **no English Wikipedia article**. Then a greedy picker
  (`scripts/lib/select-women.mjs`, unit-tested) works as follows:
  - it starts from log(sitelinks);
  - it penalises occupations already picked;
  - it reserves about a third of places for women without English articles (when enough
    exist);
  - it lightly penalises crowding into one century.
- **Editorial exclusion:** the *automated* seed excludes adult-industry performer
  occupations (`EXCLUDED_OCCUPATIONS` in the script). Without this, the "no English
  article" pool for the USA was dominated by performers whose English articles had been
  deleted for notability. Curators can still add anyone through the contribution workflow.
- **Location precision:** points sit at the recorded birthplace (city or town level).
  Where Wikidata gives only the country as birthplace, the point is the country's
  coordinate and the record has `approxLocation: true`.
- **Birthplaces spanning several countries:** some birthplaces are regions or
  contested places with several countries (`P17`), for example "Central Asia" for
  Tomyris, "Epirus", or places in Israel/Palestine. Such a woman is found by each
  country's query. The build merges her into **one record** whose `countries` array
  lists all of them, sorted, with **no primary country chosen**. If the place spans
  3 or more countries, the point is a regional centre and is marked `approxLocation: true`.
  The full run on 2026-12-05 had 42 such records.
- **Wikipedia links kept:** English plus the country's official languages (`P37` → `P424`),
  up to 4. If none of those exist, the first available articles are used.
- **Known data-quality limits:** these come from Wikidata itself and are not corrected here.
  - Some occupation statements are wrong.
  - Some birth years are missing.
  - Bot-created articles inflate sitelink counts for some sportspeople.
  - Records carry `curated: false`. Approved contributor additions are merged in the app
    and shown as curated.
- **User-Agent:** set `DATA_BUILD_USER_AGENT` to include the repository URL (the CI
  workflow does this), per the Wikimedia User-Agent policy.
