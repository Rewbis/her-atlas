# Roadmap

Things deliberately left out for now, and why. The build milestones are
tracked in the main README.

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
service must run in the UK and be covered in `docs/DATA_PROTECTION.md`
(milestone 8).
