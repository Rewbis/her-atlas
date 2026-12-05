# Her Atlas (working title)

An interactive 3D globe showing women's position, achievements and struggles by
country, with curated testimonies and an invite-only, approver-reviewed
contribution workflow.

Inspired by, but not affiliated with, other "world maps of women" projects.

## Status

Milestone 1: scaffold, rotating globe, country hover/click.

## Develop

```sh
npm install
node scripts/build-countries.mjs   # regenerates public/data/countries.geojson
npm run dev
```

Data sources and exact endpoints: [scripts/SOURCES.md](scripts/SOURCES.md).

A full README (deployment, withdrawal process, data protection) comes in milestone 8.
