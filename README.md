# Her Atlas (working title)

An interactive 3D globe showing women's position, achievements and struggles by
country, with curated testimonies and an invite-only, approver-reviewed
contribution workflow.

Inspired by, but not affiliated with, other "world maps of women" projects.

## Status

All eight milestones are built: [docs/ROADMAP.md](docs/ROADMAP.md) lists them, what must
happen before launch, and the features left out for now. The site is at
https://her-atlas.pages.dev, hidden from search engines until launch. **No real testimony
should be published until the first list in [docs/DATA_PROTECTION.md](docs/DATA_PROTECTION.md)
is done.**

## What is where

| Address | What it is |
|---|---|
| `/` | The globe, country search, and the same information as a list |
| `/about` | Sources, licences and how testimonies are handled |
| `/privacy` | Privacy notice (draft) |
| `/complain` | Form for complaints and requests about personal information |
| `/contribute` | Contributor and approver area, by invitation |

The database and its rules: [supabase/README.md](supabase/README.md).

## Accessibility

The target is WCAG 2.2 AA. Everything on the globe can also be reached from the country
search and the list, by keyboard. The list appears by itself where 3D graphics are not
available. The globe keeps still for people whose device asks for less motion, and anyone
can stop it. On 2026-12-24 every page and contributor screen was checked automatically with
axe-core and the two faults it found were fixed. Text contrast is at least 6.6:1. Automatic checks find only some
problems: it has not been tried with a real screen reader.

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
review ([docs/DATA_PROTECTION.md](docs/DATA_PROTECTION.md)). Nobody can recall copies other people have already saved.

If consent has an end date, the same happens by itself when that day is over; the
public files are deleted within about an hour.

## Removing a notable woman

If a woman shown on the globe asks to be left out:

1. Find her Wikidata ID, such as Q42, in the address of her Wikidata page.
2. Add it to `EXCLUDED_WOMEN` in `.env`, separated by commas.
3. Run `npm run data:leave-out`, then commit and push the changed file.
4. Save the same full list as the Actions secret `EXCLUDED_WOMEN` on GitHub (Settings >
   Secrets and variables > Actions). Without this, the weekly update proposes her again.
5. If a contributor added or edited her entry, withdraw that submission too.

Never put the list in a committed file or a commit message: the repository is public and
would show who had asked. Earlier versions of the data stay in its history.

## Develop

```sh
npm install
npm run dev

npm run data:countries    # Natural Earth shapes   -> public/data/countries.geojson
npm run data:indicators   # WHO, OWID, World Bank  -> public/data/indicators/
npm run data:women        # Wikidata (slow, ~4h; resumable via scripts/.cache)
npm run data:leave-out    # remove the women in EXCLUDED_WOMEN from the site's file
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
| WHO GHO (IPV estimates) | WHO's own terms: public health purposes, not commercial |
| World Bank WBL, IPU via the World Bank | CC BY 4.0 |

Details and one open question for WHO are in [scripts/SOURCES.md](scripts/SOURCES.md).
