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
migrations narrow them). The shim is **test-only**. Before relying on the
policies in production, run the migrations against a real Supabase database
too (milestone 5, when the project exists).

## Roles

| Who | How they get it | Can |
|---|---|---|
| Public (`anon`) | Anyone | Read live publications and support services. Nothing else. |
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

## Files

| Bucket | Who writes | Who reads |
|---|---|---|
| `quarantine` | Contributor, into `<their id>/<editable submission id>/` only | Nobody through the API |
| `review-media` | Server, after stripping metadata | Approvers (short-lived signed URLs) |
| `consent-forms` | Server, after stripping metadata | Approvers (short-lived signed URLs) |

All three are private, with file type and size limits. Published media goes out
through the media adapter (milestone 7), never from these buckets.

## Audit log

Every insert, update and delete on the app's tables writes a row to
`audit_log`: actor, time, table, row, and old and new values. It is
append-only: UPDATE, DELETE and TRUNCATE are refused for every role, including
the service role and the table owner. Only approvers can read it.

## Open questions (need a decision or legal review)

- The audit log copies personal data, such as consent details and emails, and is
  never deleted. How this fits with erasure requests under UK GDPR needs legal
  review (to be covered in `docs/DATA_PROTECTION.md`, milestone 8).
- Whether a testimony's curator is credited publicly. For now curator fields are private.
- Upload limits are 50 MB for media and 20 MB for consent forms; video files are
  not accepted (see [the roadmap](../docs/ROADMAP.md)). The Supabase
  plan's global limit may be lower.
