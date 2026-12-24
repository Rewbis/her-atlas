# Her Atlas (working title)

An interactive 3D globe showing women's position, achievements and struggles by
country, with curated testimonies and an invite-only, approver-reviewed
contribution workflow.

Inspired by, but not affiliated with, other "world maps of women" projects.

## Status

Milestone 5: contributor area at `/contribute.html` (magic-link sign-in, invites,
forms for all three submission types) and server functions that remove hidden
metadata from uploads. Earlier: database, access rules and audit log (4,
[supabase/README.md](supabase/README.md)); choropleth, notable-women points and
country panel (3); data build scripts and sources (2). Next: the approver's
review dashboard (6).

Deferred features: [docs/ROADMAP.md](docs/ROADMAP.md).

## Develop

```sh
npm install
npm run dev

npm run data:countries    # Natural Earth shapes   -> public/data/countries.geojson
npm run data:indicators   # WHO, OWID, World Bank  -> public/data/indicators/
npm run data:women        # Wikidata (slow, ~4h; resumable via scripts/.cache)
npm run test:scripts
npm run test:db           # migrations + RLS tests in an in-process Postgres (no Docker)
npm run test:functions    # metadata removal and contributor form tests

# These use the hosted project in .env:
npm run test:db:hosted    # same RLS tests on the real database, rolled back at the end
npm run test:e2e          # sign-in, rules and uploads with a temporary account
npm run db:seed-approver  # make everyone in APPROVER_EMAILS an approver
```

Data sources and exact endpoints: [scripts/SOURCES.md](scripts/SOURCES.md).

## Licences

The **code** is MIT-licensed (see [LICENSE](LICENSE)). The MIT licence does
**not** cover the data in `public/data/`, which keeps the licence of each source:

| Data | Licence |
|---|---|
| Country shapes (Natural Earth) | Public domain |
| Notable women (Wikidata) | CC0 1.0. Wikipedia articles are linked, not copied |
| OWID charts and processing | CC BY 4.0 |
| WHO GHO (IPV estimates) | Unconfirmed; possibly CC BY-NC-SA 3.0 IGO |
| World Bank WBL, IPU via OWID | Unconfirmed |

Details and the open questions are in [scripts/SOURCES.md](scripts/SOURCES.md).

A full README (deployment, withdrawal process, data protection) comes in milestone 8.
