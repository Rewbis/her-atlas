# Her Atlas (working title)

An interactive 3D globe showing women's position, achievements and struggles by
country, with curated testimonies and an invite-only, approver-reviewed
contribution workflow.

Inspired by, but not affiliated with, other "world maps of women" projects.

## Status

Milestone 7: testimonies are published with their recordings, pictures and linked
videos; publication ends when consent does; withdrawal deletes the public files;
approvers keep a list of support services for each country. Earlier: review and
publishing (6); contributor area and removal of hidden file details (5);
database, access rules and audit log (4, [supabase/README.md](supabase/README.md));
colours, points and country panel (3); data scripts and sources (2). Notification
emails stay off until an email service is set up. Next: public launch (8). All milestones: [docs/ROADMAP.md](docs/ROADMAP.md).

Deferred features: [docs/ROADMAP.md](docs/ROADMAP.md).

## Putting the site online

Every push to `main` that passes the checks is deployed to Cloudflare Pages by
the `deploy` job in [ci.yml](.github/workflows/ci.yml). It creates the
`her-atlas` project the first time, and does nothing until the repository has
these two Actions secrets:

- `CLOUDFLARE_API_TOKEN`: a custom token with one permission, Account >
  Cloudflare Pages > Edit
- `CLOUDFLARE_ACCOUNT_ID`

The website's own settings are in `.env.production`. They are public by design.
Security headers are in `public/_headers`; an address the site needs to load
from must be allowed there. That file also keeps the site out of search engines
until launch.

After the first deployment, set the Site URL in Supabase to the live address
followed by `/contribute`, and add the live address followed by `/**` to the
Redirect URLs.

## Withdrawing a testimony

A speaker can withdraw at any time, without giving a reason to the public.

1. She contacts whoever collected her testimony, or the site, in the way written
   on her consent record.
2. Her contributor opens the submission and chooses **Withdraw**. If they cannot
   be reached, any approver can do it from the review page. A suspended or
   removed contributor's testimony can still be withdrawn by an approver.
3. The testimony leaves the site at once, and the public copies of recordings and
   pictures are deleted. A browser or delivery server may keep a copy for up to a
   minute. If deleting fails, an hourly job tries again.
4. A **linked video** is on someone else's YouTube or Vimeo account. The site stops
   showing it, but whoever uploaded it must delete it there.

The reason is private to the contributor and approvers. Withdrawal is final. The
reviewed files, consent form and version history stay in private storage for
approvers. How long to keep them, and how to erase them on request, needs legal
review (milestone 8). Nobody can recall copies other people have already saved.

If consent has an end date, the same happens by itself when that day is over; the
public files are deleted within about an hour.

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
npm run db:schedule-cleanup # set up the hourly deletion of files that must no longer be public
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
