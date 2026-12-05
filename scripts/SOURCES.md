# Data sources

Every source the build scripts use is listed here with the exact endpoint that
was checked and confirmed to return data. If a source stops responding, its
script exits non-zero rather than writing partial or made-up data.

## Base geography

### Natural Earth — 1:110m Admin 0 Countries

- **Script:** `scripts/build-countries.mjs` → `public/data/countries.geojson`
- **Endpoint:** `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_110m_admin_0_countries.geojson`
  (pinned to tag `v5.1.2` so the geometry doesn't change under us)
- **Verified:** 2026-12-05. HTTP 200, 838,726 bytes, 177 features.
- **Licence:** Public domain (Natural Earth terms of use). Attribution appreciated, not required.
- **Join key:** `ISO_A3_EH`. Plain `ISO_A3` is `-99` for France and Norway.
- **Non-ISO territories:** `ISO_A3_EH` is `-99` for N. Cyprus (`CYN`), Somaliland (`SOL`)
  and Kosovo (`KOS`). They keep Natural Earth's `ADM0_A3` code and are flagged
  `isIso: false`, so they never join to ISO3 datasets by accident. They show as "no data"
  unless a dataset publishes them under a code we map to deliberately. Kosovo, for example,
  is `XKX` at the World Bank and `OWID_KOS` at OWID; this needs a per-source decision in milestone 2.

_Statistical sources (WHO, OWID, IPU, World Bank, Wikidata) are added in milestone 2._
