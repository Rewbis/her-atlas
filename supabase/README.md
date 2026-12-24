# Database (Supabase)

All schema lives in `migrations/`, applied in filename order. RLS is enabled
on every table, and each rule has a test in `tests/rls.test.mjs`.

```sh
npm run test:db   # runs every migration in a throwaway in-process Postgres, then the RLS tests
```

The tests use [PGlite](https://pglite.dev) (Postgres compiled to WebAssembly),
so they need no Docker and no Supabase project. `tests/supabase-shim.sql`
stands in for the parts of Supabase the migrations rely on: the `anon`,
`authenticated` and `service_role` roles, `auth.users`, `auth.uid()`, a minimal
`storage` schema, and Supabase's broad default grants (so the tests prove the
migrations narrow them). The shim is **test-only**.
`npm run test:db:hosted` runs the same tests against the real project inside a
transaction that is always rolled back. Run it after changing a migration: it
has already caught a difference the shim missed.

## Applying changes to the hosted project

```sh
npx supabase db push --remote "<SUPABASE_DB_URL>" --dry-run   # then again without --dry-run
npx supabase functions deploy invite uploads notify media --use-api --remote=<project ref>
```

Then run `npm run db:schedule-cleanup` once.

Functions need `SUPABASE_ACCESS_TOKEN` in the environment. Settings in
`config.toml` do not reach the hosted project; set these in the dashboard:

- sign-up off;
- Site URL and Redirect URLs (Authentication > URL Configuration);
- an email service (SMTP). Without one, Supabase only emails the project's own
  team, and only 2 messages an hour, so contributors cannot be invited.

## Roles

| Who | How they get it | Can |
|---|---|---|
| Public (`anon`) | Anyone | Read live publications and support services. Send a complaint or request, but not read any. Nothing else. |
| Contributor | Invited by an approver; the account is created from an open invite | Draft, edit, submit and withdraw **their own** submissions, only for countries in their scope (none = any country). Comment on their own submissions. Upload to their own quarantine folder. |
| Approver | Email listed via `public.bootstrap_approver()` (service role only; never hardcoded) | Everything above for every submission, plus invites, contributor scope and suspension, review, publish, withdraw on a speaker's behalf, support services, audit log, private files. |

Sign-up is disabled (`config.toml`). An account created any other way gets no
profile, and therefore no more access than the public. A suspended contributor
loses access but can still withdraw their own work.

## Workflow

```
draft ──submit──▶ submitted ──review──▶ changes_requested ──submit──▶ submitted …
                                    ├──▶ rejected   (reason required; final)
                                    └──▶ approved ──publish──▶ published
any state except rejected/withdrawn ──withdraw (reason required, private)──▶ withdrawn (final)
```

Status columns cannot be written by clients. The functions
`submit_submission`, `review_submission`, `publish_submission` and
`withdraw_submission` are the only way to move a submission, and each checks
the caller.

Approving a **testimony** is blocked until:
- a consent record exists **with** a signed form attached (the path is written by the server only);
- every uploaded file has had its metadata stripped;
- the approver confirms each checklist item: `consent_attached`, `anonymity_honoured`,
  `metadata_stripped`, `transcript_matches_media`, `no_unconsented_third_parties`, `no_location_risk`.

## What the public sees

Publishing copies a **sanitised** version into `publications`, built inside the
database:
- an anonymous testimony has no attribution;
- a testimony has a country only: no place or coordinates exist for testimonies at all;
- consent, curator, contributor, review and file details are never copied.

Delayed publication: the copy is hidden until `publish_after`. Correcting a
published item creates a new version; older versions stay as history, which
only approvers can read. Withdrawal unpublishes at once and keeps history.

A publication also ends by itself after the consent's "Show until" day (UTC).
Changing that date takes effect at once. A testimony marked audio only never
shows pictures or video, and every published picture needs a description.

## Files

| Bucket | Who writes | Who reads |
|---|---|---|
| `quarantine` | Contributor, into `<their id>/<editable submission id>/` only | Nobody through the API |
| `review-media` | Server, after stripping metadata | Approvers (short-lived signed URLs) |
| `consent-forms` | Server, after stripping metadata | Approvers (short-lived signed URLs) |
| `published-media` | Server, when an approver publishes | Anyone with the address |

The first three are private. All have file type and size limits. Addresses in
`published-media` are random and only a live publication reveals them; the
bucket cannot be listed. With a "Don't publish before" date, files are copied when
the approver publishes, but their address stays hidden until that date.

## Server functions

- `invite` saves the invite as the signed-in approver, creates the account and
  sends the email. If the email fails, the invite and account are removed.
- `uploads` cleans a quarantined file, stores the clean copy and deletes the
  original. It also deletes files along with their rows; rows that point at a
  file cannot be deleted directly.
- `media` copies a testimony's files to `published-media` and publishes it. Its
  `cleanup` action deletes public copies that no live publication uses. It runs
  after each withdrawal and every hour, and needs no sign-in or stored key: it
  takes no input and only deletes what the database lists. To use a different
  media service, add it to `_shared/media.mjs`, allow its name in
  `media_assets.provider`, and set `MEDIA_PROVIDER`. The same clean-up deletes
  uploads left unprocessed in `quarantine` for a day.
- `notify` sends queued emails. The database queues one for each person a
  change concerns, and never for the person who made it. Emails say only that
  something changed, not what, who or where, because others may read them.

To switch emails on, verify a sending domain with Resend, then:

```sh
npx supabase secrets set --env-file <private file> --remote=<project ref>
```

The file needs `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `EMAIL_FROM` and
`CONTRIBUTE_URL` (the address of `contribute.html`). Keep it out of git. Resend
stores email addresses and logs in the United States whichever sending region
is chosen (checked 2026-12-24); see `docs/DATA_PROTECTION.md`. Emails over
a day old are dropped, so switching this on does not send old news. To use
another service, add it to `functions/_shared/email.mjs`.

Cleaning (`functions/_shared/strip.mjs`) keeps only what a file needs to display
or play, works from the bytes rather than the file name, and refuses anything
unusual. It does not change what can be seen or heard. Colour profiles are
dropped, so some photos may look slightly different.

## Audit log

Every insert, update and delete on the app's tables, except `complaints`, writes a row to
`audit_log`: actor, time, table, row, and old and new values. It is
append-only: UPDATE, DELETE and TRUNCATE are refused for every role, including
the service role and the table owner. Only approvers can read it.

## Open questions (need a decision or legal review)

- The audit log copies personal data, such as consent details and emails, and is
  never deleted. How this fits with erasure requests under UK GDPR needs legal
  review (see `docs/DATA_PROTECTION.md`).
- Whether a testimony's curator is credited publicly. For now curator fields are private.
- Upload limits are 50 MB for media and 20 MB for consent forms; video files are
  not accepted (see [the roadmap](../docs/ROADMAP.md)). The Supabase
  plan's global limit may be lower.
