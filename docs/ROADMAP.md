# Roadmap

The build milestones, then the features deliberately left out for now and why.

## Milestones

Work pauses for review after each one.

| # | Milestone | Status |
|---|---|---|
| 1 | Project setup and rotating globe, with country hover and click | Done |
| 2 | Data scripts and documented sources ([SOURCES.md](../scripts/SOURCES.md)) | Done; one licence question for WHO is open |
| 3 | Country colours, notable-women points, birth-year slider, country panel | Done |
| 4 | Database, access rules and their tests, approver setup | Done |
| 5 | Sign-in, invites, the three submission forms, metadata removal | Done; inviting people outside the Supabase team needs an email service |
| 6 | Approver dashboard: review queue, preview, comparison with existing records, approve / reject / request changes, audit log view, email notifications, published contributions on the globe | Done; notification emails need an email service |
| 7 | Testimony safeguards: consent, anonymity and withdrawal from start to finish, plus publishing media through a swappable provider, support services for each country | Done |
| 8 | Public launch: Cloudflare Pages deployment, accessibility pass (country search, list view without the globe), README, [DATA_PROTECTION.md](DATA_PROTECTION.md) | Built; the points under "Before launch" are open |

## Before launch

- The list in [DATA_PROTECTION.md](DATA_PROTECTION.md), "Before the first real testimony"
- Someone to check the Complaints tab and the contact address at least once a week
- An email service and a domain, so that contributors can be invited
- A check with a real screen reader and with people who use one
- WHO's answer on its figures ([SOURCES.md](../scripts/SOURCES.md))
- Support services for each country, checked by a person
- Remove `noindex` from `public/_headers`

GitHub already runs the tests on every push.

# Deferred features

The public summary is "What's next" in [about.html](../about.html). Keep the two in step.

## Cloudflare Stream

The original plan was to publish media through Cloudflare Stream. Its docs list
only video files as uploads, not audio or images, and no way to keep files in the
UK (checked 2026-12-24). Recordings and pictures are published from Supabase in
London instead. Revisit this with video uploads: a new service is one entry in
`supabase/functions/_shared/media.mjs`.

## Video uploads

**Now:** a testimony can be text, audio, or a link to an unlisted Vimeo or
YouTube video. Video files cannot be uploaded.

**Why:** a video file can carry hidden details, such as where and when it was
filmed and on which device. For a survivor, that is a safety risk, so files must
be cleaned on a server before anyone reviews them. Cleaning large video files
needs a tool (ffmpeg) and more memory than Supabase's server functions offer
(256 MB of memory and 2 seconds of CPU time per request, checked 2026-12-06).

**What it needs:** a small cleaning service running ffmpeg and exiftool in a
London region. It would take files from the private `quarantine` bucket, clean
them, and put them in `review-media`. The database already supports this flow.
It adds a hosting account and a monthly cost.

**Until then:** a linked video sits on Vimeo's or YouTube's servers, not ours.
The app cannot clean it, and the approver must check it by eye.

## Larger or additional audio files

Uploads are capped at 50 MB and limited to MP3, M4A and WAV. The video cleaning
service would lift both limits.

## Voice alteration and face blurring

A contributor can flag that a testimony needs these, but the app does not do
them. They must be done before the file is uploaded or linked. Doing it in the
app depends on the same cleaning service.

## Fixed rule: where testimony files are processed

Data security comes first. Raw testimony and consent files must not be
processed on GitHub Actions or other general-purpose build servers. Any future
service must run in the UK and be covered in [DATA_PROTECTION.md](DATA_PROTECTION.md).
