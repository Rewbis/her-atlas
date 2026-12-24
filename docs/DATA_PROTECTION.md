# Data protection

**Draft, 24 December 2026.** This describes what the app does and lists what
still has to be decided. It is not legal advice. Items marked **⚖️** need a
qualified adviser. Do not publish a real testimony until the list under
"Before the first real testimony" is done.

- **Person responsible (data controller):** Brian Westerman
- **Contact address for requests:** mr.wstrmn@gmail.com (public; check it at least once a week)
- **Public version:** [privacy.html](../privacy.html). Change both together.

## Before the first real testimony

1. Done: contact address added here, in the privacy notice and on the complaints form.
2. Get advice on the ⚖️ list below.
3. Complete the impact assessment at the end of this document.
4. Decide how long to keep things ("How long things are kept").
5. Check whether the data protection fee is due, and pay it if so.
6. Write the consent form and information sheet that speakers receive.
7. Agree the data processing terms offered by Supabase and Cloudflare, and keep copies.
8. Try one full withdrawal and one full erasure using made-up data.

## Points for a legal adviser ⚖️

1. **Lawful basis.** Is explicit consent the right basis for testimonies (UK GDPR
   Article 6(1)(a) and Article 9(2)(a))? Is it freely given if a contributor
   organisation also supports the speaker?
2. **The log that cannot be erased.** `audit_log` keeps old and new values of every
   change, including testimony text, consent details and email addresses. Nobody can
   change or delete it, by design. That conflicts with a request to erase (Article 17).
   Options: keep only the names of changed fields, remove old values after a set time,
   or allow a controlled erasure that leaves a note.
3. **Private copies after withdrawal.** Withdrawal removes the public version but keeps
   the reviewed files, the consent form and earlier versions. Article 17(1)(b) requires
   erasure when consent is withdrawn and no other legal ground applies. Is there a
   ground for keeping any of it, such as proof that consent was given? For how long?
4. **Other people in a testimony.** A speaker may describe or accuse someone who can be
   recognised. Consider defamation, allegations of crime (Article 10), live court cases
   and the lifelong anonymity of victims of sexual offences.
5. **Journalism, art and literature exemptions.** Do they apply, and should the site rely on them?
6. **Speakers outside the UK.** Do the laws of the speaker's country, or EU GDPR, also apply?
7. **Children and people who cannot consent alone.** The app does not ask a speaker's
   age. The safest rule is to accept adults only until advised.
8. **Living notable women.** Their details come from Wikidata without their knowledge.
   Is legitimate interests the right basis, and how should they be told (Article 14)?
9. **Transfers abroad.** Supabase, Cloudflare, GitHub, Google, Vimeo and Resend operate
   outside the UK. What safeguards does each need?
10. **Data protection fee.** The exemptions are in the Schedule to the Data Protection
    (Charges and Information) Regulations 2018. "Personal, family or household affairs"
    may not cover a public website.
11. **Security cookie.** Does Supabase's `__cf_bm` cookie count as strictly necessary?
12. **Personal liability.** One named person carries the responsibility. Would a
    charity, company or partner organisation be better?

## What is stored

| Information | About | Where | Who can see it |
|---|---|---|---|
| Testimony text, translation, chosen name, content warnings | Speaker, and anyone she mentions | Database | Its contributor and approvers; the published part is public |
| Recordings and pictures | Speaker | `review-media`; a copy in `published-media` when published | Approvers; the published copy is public |
| Consent details: dates, limits, who collected it, how to withdraw | Speaker, collector | Database | Its contributor and approvers |
| Signed consent form | Speaker | `consent-forms` | Approvers, through short-lived links |
| Curator name and organisation | Curator | Database | Its contributor and approvers |
| Contributor email, name, countries, role; invites | Contributors | Database and Supabase sign-in | The person and approvers |
| Review comments, decisions, withdrawal reasons | Contributors, sometimes speakers | Database | The contributor and approvers |
| Complaints and requests: message, and name and contact if given | Anyone | Database; not copied to the change log | Approvers |
| Log of every change | All of the above except complaints | `audit_log` | Approvers |
| Notable women: name, years, birthplace, occupation, description | Women in history and living women | The website's files, the public GitHub repository; additions in the database | Public |
| Connection records | Visitors and contributors | Cloudflare and Supabase | The account holder and those companies |

Testimonies have no field for a town or coordinates. A contributor could still type
one into the text, so the approver must confirm there is no location risk.

The project owner can also reach everything through the Supabase dashboard, and access
there is not written to `audit_log` when data is only read.

## Services used

| Service | Used for | Location | Status |
|---|---|---|---|
| Supabase | Database, files, sign-in, server functions | Stored in London (eu-west-2) | In use. Functions may run in another region ⚖️ |
| Cloudflare Pages | Delivers the website; holds no testimonies in its files | Worldwide | In use |
| GitHub | Code, public figures, checks and deployment; no testimonies | Mainly United States | In use |
| YouTube and Vimeo | Linked videos, if a contributor uses one | Outside our control | Loads only when a visitor asks |
| Resend | Notification emails | Stores addresses and logs in the United States (checked 2026-12-24) | **Not in use** |

Raw testimonies and consent forms must never be processed on GitHub Actions.

## Lawful basis

_Placeholder. Confirm each with an adviser ⚖️._

| Activity | Proposed basis |
|---|---|
| Publishing a testimony | Explicit consent |
| Keeping proof of consent | To be decided |
| Contributor accounts and the change log | Legitimate interests |
| Notable women | Legitimate interests |
| Connection records and security | Legitimate interests |

## How long things are kept

"Now" is what the app does today. "Proposed" is only a starting point for discussion ⚖️.

| Information | Now | Proposed |
|---|---|---|
| Original upload, before hidden details are removed | Deleted straight after cleaning. If an upload is cut off, deleted within about 25 hours | Same |
| Draft | Until its author deletes it | Delete after 12 months without changes |
| Rejected testimony and its files | Forever | 3 months |
| Public copies of files | Until withdrawal or the end of consent, then deleted within about an hour | Same |
| Private files and text after withdrawal | Forever | 30 days, sooner if asked |
| Consent form after withdrawal | Forever | To be advised |
| Change log | Forever | To be advised |
| Complaint or request | Until an approver deletes it | 12 months after closing |
| Contributor account | Until removed by hand | 12 months after last use |

A proposed period that differs from "Now" is not built yet.

## Protections in place

- Only invited people have accounts. Sign-up is off.
- Database rules decide what each person can read or change, and are tested automatically.
- Contributors see only their own submissions. Approvers are set by configuration.
- A testimony cannot be approved or published without a signed consent form.
- Hidden details, including location, are removed from every file before review.
- Private files open only for approvers, through links that expire quickly.
- The public version is a separate copy that leaves out private fields.
- Publication ends by itself when consent does.
- The site's security headers limit which other services it can load from.

**Known gaps**

- Sign-in uses an emailed link with no second step. Anyone who can read an
  approver's email can sign in as them. Protect that mailbox with two-step sign-in.
- The app does not disguise voices or blur faces.
- No separate backup is set up. Check what the Supabase plan includes.
- An approver can approve their own submission.
- Erasure after submission has no button (next section).

## Requests from people

Speakers, contributors, notable women and people mentioned in a testimony can all ask.
The normal limit is one month (UK GDPR Articles 12(3) and 12A).

1. **Record** the date, the request and how to reply safely. Ask a speaker whether that
   contact is safe before writing details; someone else may read her messages.
2. **Check who is asking**, using as little extra information as possible. For a speaker,
   go through whoever collected her testimony or details on the consent form.
3. **Act:**
   - **Withdraw:** choose Withdraw in the contributor area. Do this first, the same day.
   - **Copy:** collect the submission, consent record, files and log entries. Remove
     other people's details.
   - **Correct:** edit and publish a new version. Earlier versions stay in private history.
   - **Erase:** withdraw first. A submitted testimony, its files and its earlier versions
     must then be deleted by hand in Supabase. The change log cannot be erased today ⚖️.
   - **Notable woman:** add her Wikidata ID to the private leave-out list
     (see the README, "Removing a notable woman"). She then stays off the weekly update too.
     Earlier versions of the file remain in GitHub's public history ⚖️.
4. **Reply** with what was done, or why not, and how to complain.

**Complaints.** Since 19 June 2026, section 164A of the Data Protection Act 2018 requires
an easy way to complain, such as an electronic form, an acknowledgement within 30 days, and
a reply without undue delay. The form at `/complain` takes complaints and requests; they
appear under **Complaints** in the contributor area with the date to confirm receipt by.
Nothing alerts approvers, so check at least once a week, and reply by hand. The law also
asks for another way to complain: the contact address above. The form accepts
at most 30 messages an hour in total, to stop a flood.

## If something goes wrong

A breach includes data seen, lost, changed or published by mistake.

1. Stop it: withdraw the testimony, suspend the account, or replace the exposed key.
2. Write down what happened, when, whose data and what was done. This is always required.
3. Decide the risk to the people involved. For a speaker, think first about her safety.
4. Unless a risk is unlikely, tell the regulator within 72 hours of finding out
   (Article 33), at https://ico.org.uk.
5. If the risk is high, tell the people affected without delay (Article 34), in a way that is safe for them.

## Impact assessment (DPIA) template

Article 35 requires this before processing that is likely to be high risk. Testimonies of
violence probably are, so complete it before the first one. The four parts below follow
Article 35(7). Also check the regulator's own template at https://ico.org.uk.

**Completed by:** ________ **Date:** ________ **Review date:** ________

### 1. What is planned

- Purpose, and who benefits:
- Whose information, how many people, which countries:
- What is collected, and how it moves (start from "What is stored"):
- Who else is involved, including contributor organisations:

### 2. Is it necessary and fair?

- Lawful basis for each activity:
- Could the aim be met with less information, or without real testimonies?
- How speakers learn what will happen, in a language they understand:
- How consent stays free, specific and easy to withdraw:
- Views of speakers, or of organisations that support them:

### 3. Risks

Score likelihood and harm as low, medium or high. The rows are prompts, not a full list.

| Risk to people | Likelihood | Harm | What already helps | What more is needed | Risk left |
|---|---|---|---|---|---|
| A speaker is recognised by her voice, face, story or rare situation | | | Anonymity check, country only | | |
| An abuser finds out that she took part | | | Emails carry no details | | |
| A testimony is copied and stays online after withdrawal | | | Told in advance; public files deleted | | |
| Someone gets into an approver's email or account | | | Invite only, change log | | |
| Consent was pressured or misunderstood | | | Signed form required | | |
| A third person is named or accused | | | Approver check | | |
| Telling or seeing her story again causes distress | | | Content warnings, support services | | |
| Private records are kept longer than needed | | | None yet | | |
| A video service tracks visitors | | | Loads only when asked | | |

### 4. Decision

- Measures agreed, by whom and by when:
- Risks accepted, and why:
- Adviser's comments:
- If a high risk remains, consult the regulator before starting (Article 36): yes / no
- Signed: ________ Date: ________

## Sources

Legal points were read on 2026-12-24 at legislation.gov.uk: UK GDPR Articles 9, 12, 13, 17,
33 and 35, Data Protection Act 2018 section 164A, and the Schedule to the 2018 Charges
Regulations. Other articles are cited from general knowledge. The regulator's guidance
could not be opened by the tools used here, so check it at https://ico.org.uk.
