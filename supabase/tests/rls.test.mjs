// Row Level Security and workflow tests. Run with: npm run test:db
//
// The tests share one database and build on each other in order:
// accounts -> drafts -> review -> publish -> withdraw.

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ANON, SERVICE, CHECK_FAILED, INVALID_STATE, NOT_FOUND, PERMISSION_DENIED, freshDb, rejects,
} from './harness.mjs';

const FULL_CHECKLIST = {
  consent_attached: true, anonymity_honoured: true, metadata_stripped: true,
  transcript_matches_media: true, no_unconsented_third_parties: true, no_location_risk: true,
};

let db;
const u = {}; // user ids
const sub = {}; // submission ids

async function newSubmission(who, kind, iso3) {
  const [row] = await db.as(who, 'insert into public.submissions (kind, iso3) values ($1, $2) returning id', [kind, iso3]);
  return row.id;
}

async function addTestimony(who, id, extra = {}) {
  const d = {
    title: 'Placeholder title', transcript: 'Placeholder transcript.', language: 'en',
    anonymity: 'anonymous', public_name: null, ...extra,
  };
  await db.as(who,
    `insert into public.testimony_details (submission_id, title, transcript, language, anonymity, public_name, content_warnings)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [id, d.title, d.transcript, d.language, d.anonymity, d.public_name, d.content_warnings ?? []]);
}

before(async () => {
  db = await freshDb();
});
after(() => db?.close());

describe('schema hygiene', () => {
  test('every table in public has RLS enabled', async () => {
    const rows = await db.owner(`
      select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`);
    assert.deepEqual(rows, []);
  });

  test('anon cannot execute any function in public or app except the pure validators and the complaints form', async () => {
    const rows = await db.owner(`
      select n.nspname || '.' || p.proname as fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'app') and has_function_privilege('anon', p.oid, 'execute')
      order by 1`);
    assert.deepEqual(rows.map((r) => r.fn), ['app.is_iso3_list', 'app.is_url_list', 'public.submit_complaint']);
  });

  test('no client role can write to the audit log or approver list', async () => {
    const rows = await db.owner(`
      select r.rolname, t.tbl, p.priv from (values ('anon'), ('authenticated')) r(rolname)
      cross join (values ('public.audit_log'), ('app.approver_emails')) t(tbl)
      cross join (values ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p(priv)
      where has_table_privilege(r.rolname, t.tbl, p.priv)`);
    assert.deepEqual(rows, []);
  });
});

describe('accounts, approvers and invites', () => {
  test('bootstrap_approver is service-role only', async () => {
    await rejects(db.as(ANON, `select public.bootstrap_approver('a@example.test')`), PERMISSION_DENIED);
    await db.as(SERVICE, `select public.bootstrap_approver('Approver@Example.test')`);
    u.approver = await db.createUser('approver@example.test');
    const [p] = await db.owner('select role, status from public.profiles where id = $1', [u.approver]);
    assert.deepEqual(p, { role: 'approver', status: 'active' });
  });

  test('bootstrap_approver also promotes an existing account', async () => {
    u.approver2 = await db.createUser('second@example.test');
    assert.equal((await db.owner('select 1 from public.profiles where id = $1', [u.approver2])).length, 0);
    await db.as(SERVICE, `select public.bootstrap_approver('second@example.test')`);
    const [p] = await db.owner('select role from public.profiles where id = $1', [u.approver2]);
    assert.equal(p.role, 'approver');
  });

  test('a signed-in non-approver cannot call bootstrap_approver', async () => {
    u.stranger = await db.createUser('stranger@example.test');
    await rejects(db.as(u.stranger, `select public.bootstrap_approver('stranger@example.test')`), PERMISSION_DENIED);
  });

  test('an account created without an invite gets no profile and no access', async () => {
    assert.equal((await db.owner('select 1 from public.profiles where id = $1', [u.stranger])).length, 0);
    await rejects(newSubmission(u.stranger, 'testimony', 'GBR'), PERMISSION_DENIED);
  });

  test('only approvers can create and read invites', async () => {
    await rejects(
      db.as(u.stranger, `insert into public.invites (email) values ('x@example.test')`),
      PERMISSION_DENIED,
    );
    await rejects(db.as(ANON, 'select * from public.invites'), PERMISSION_DENIED);
    await db.as(u.approver, `insert into public.invites (email, country_scope) values ('gb@example.test', '{GBR}')`);
    await db.as(u.approver, `insert into public.invites (email) values ('any@example.test')`);
    await db.as(u.approver, `insert into public.invites (email) values ('other@example.test')`);
    assert.equal((await db.as(u.stranger, 'select * from public.invites')).length, 0);
    assert.equal((await db.as(u.approver, 'select * from public.invites where invited_by = $1', [u.approver])).length, 3);
  });

  test('invites validate email and country codes', async () => {
    await rejects(db.as(u.approver, `insert into public.invites (email) values ('Not An Email')`), CHECK_FAILED);
    await rejects(db.as(u.approver, `insert into public.invites (email, country_scope) values ('y@example.test', '{gb}')`), CHECK_FAILED);
    await rejects(db.as(u.approver, `insert into public.invites (email, country_scope) values ('y@example.test', '{}')`), CHECK_FAILED);
  });

  test('an invited account becomes a contributor with the invite’s scope', async () => {
    u.gb = await db.createUser('GB@example.test');
    u.any = await db.createUser('any@example.test');
    u.other = await db.createUser('other@example.test');
    const [p] = await db.owner('select role, country_scope, invited_by from public.profiles where id = $1', [u.gb]);
    assert.deepEqual(p, { role: 'contributor', country_scope: ['GBR'], invited_by: u.approver });
    const [inv] = await db.owner(`select user_id, linked_at from public.invites where email = 'gb@example.test'`);
    assert.equal(inv.user_id, u.gb);
    assert.ok(inv.linked_at);
  });

  test('revoked and expired invites are not honoured', async () => {
    await db.as(u.approver, `insert into public.invites (email) values ('revoked@example.test')`);
    await db.as(u.approver, `update public.invites set revoked_at = now() where email = 'revoked@example.test'`);
    await db.owner(`insert into public.invites (email, invited_by, created_at, expires_at)
                    values ('late@example.test', $1, now() - interval '30 days', now() - interval '1 day')`, [u.approver]);
    const revoked = await db.createUser('revoked@example.test');
    const late = await db.createUser('late@example.test');
    assert.equal((await db.owner('select 1 from public.profiles where id = any($1)', [[revoked, late]])).length, 0);
  });

  test('members see only their own profile; approvers see all', async () => {
    const own = await db.as(u.gb, 'select id from public.profiles');
    assert.deepEqual(own.map((r) => r.id), [u.gb]);
    assert.ok((await db.as(u.approver, 'select id from public.profiles')).length >= 5);
    await rejects(db.as(ANON, 'select * from public.profiles'), PERMISSION_DENIED);
  });

  test('contributors can rename themselves but not change scope, status or role', async () => {
    await db.as(u.gb, `update public.profiles set display_name = 'GB contributor' where id = $1`, [u.gb]);
    await rejects(db.as(u.gb, `update public.profiles set country_scope = null where id = $1`, [u.gb]), PERMISSION_DENIED);
    await rejects(db.as(u.gb, `update public.profiles set status = 'removed' where id = $1`, [u.gb]), PERMISSION_DENIED);
    await rejects(db.as(u.gb, `update public.profiles set role = 'approver' where id = $1`, [u.gb]), PERMISSION_DENIED);
    // Updating someone else's profile matches no rows.
    const r = await db.as(u.gb, `update public.profiles set display_name = 'x' where id = $1 returning id`, [u.any]);
    assert.equal(r.length, 0);
  });

  test('approvers manage contributors but not approver accounts', async () => {
    await db.as(u.approver, `update public.profiles set country_scope = '{GBR,IRL}' where id = $1`, [u.gb]);
    await db.as(u.approver, `update public.profiles set country_scope = '{GBR}' where id = $1`, [u.gb]);
    await rejects(db.as(u.approver, `update public.profiles set status = 'suspended' where id = $1`, [u.approver2]), PERMISSION_DENIED);
    await rejects(db.as(u.approver, `update public.profiles set status = 'suspended' where id = $1`, [u.approver]), PERMISSION_DENIED);
  });
});

describe('drafts and country scope', () => {
  test('a scoped contributor can draft only inside their scope', async () => {
    sub.gbTestimony = await newSubmission(u.gb, 'testimony', 'GBR');
    await rejects(newSubmission(u.gb, 'testimony', 'FRA'), PERMISSION_DENIED);
  });

  test('an unscoped contributor can draft for any country', async () => {
    sub.anyWoman = await newSubmission(u.any, 'notable_woman', 'BRA');
    sub.anyIndicator = await newSubmission(u.any, 'indicator_correction', 'KEN');
  });

  test('clients cannot set status or author directly', async () => {
    await rejects(db.as(u.gb, `insert into public.submissions (kind, iso3, status) values ('testimony', 'GBR', 'published')`), PERMISSION_DENIED);
    await rejects(db.as(u.gb, `insert into public.submissions (kind, iso3, author_id) values ('testimony', 'GBR', $1)`, [u.any]), PERMISSION_DENIED);
    await rejects(db.as(u.gb, `update public.submissions set status = 'approved' where id = $1`, [sub.gbTestimony]), PERMISSION_DENIED);
  });

  test('a contributor cannot move their draft outside their scope', async () => {
    await rejects(db.as(u.gb, `update public.submissions set iso3 = 'FRA' where id = $1`, [sub.gbTestimony]), PERMISSION_DENIED);
  });

  test('contributors see only their own submissions; approvers see all; anon sees none', async () => {
    const gb = await db.as(u.gb, 'select id from public.submissions');
    assert.deepEqual(gb.map((r) => r.id), [sub.gbTestimony]);
    assert.equal((await db.as(u.other, 'select id from public.submissions')).length, 0);
    assert.equal((await db.as(u.approver, 'select id from public.submissions where id = any($1)', [Object.values(sub)])).length, 3);
    await rejects(db.as(ANON, 'select * from public.submissions'), PERMISSION_DENIED);
  });

  test('details: only the author can add them, and the kind must match', async () => {
    await addTestimony(u.gb, sub.gbTestimony);
    await rejects(addTestimony(u.other, sub.gbTestimony), PERMISSION_DENIED);
    await rejects(
      db.as(u.any, `insert into public.notable_woman_details (submission_id, name) values ($1, 'Wrong kind')`, [sub.anyIndicator]),
      CHECK_FAILED,
    );
    assert.equal((await db.as(u.other, 'select * from public.testimony_details')).length, 0);
  });

  test('anonymous testimonies cannot carry a public name', async () => {
    await rejects(
      db.as(u.gb, `update public.testimony_details set public_name = 'Real Name' where submission_id = $1`, [sub.gbTestimony]),
      CHECK_FAILED,
    );
  });

  test('consent records are private to the author and approvers', async () => {
    await db.as(u.gb,
      `insert into public.consent_records (submission_id, scope_where, consent_date, collected_by, withdrawal_instructions)
       values ($1, 'This website only', current_date, 'Placeholder curator', 'Email the curator')`, [sub.gbTestimony]);
    assert.equal((await db.as(u.gb, 'select * from public.consent_records')).length, 1);
    assert.equal((await db.as(u.other, 'select * from public.consent_records')).length, 0);
    assert.equal((await db.as(u.approver, 'select * from public.consent_records where submission_id = $1', [sub.gbTestimony])).length, 1);
    await rejects(db.as(ANON, 'select * from public.consent_records'), PERMISSION_DENIED);
    // The signed-form path is written by the server only.
    await rejects(db.as(u.gb, `update public.consent_records set form_path = 'x' where submission_id = $1`, [sub.gbTestimony]), PERMISSION_DENIED);
  });

  test('clients can register an external video but not a reviewed upload', async () => {
    await db.as(u.gb, `insert into public.media_assets (submission_id, kind, provider, provider_ref) values ($1, 'video', 'vimeo', '123456')`, [sub.gbTestimony]);
    await rejects(
      db.as(u.gb, `insert into public.media_assets (submission_id, kind, review_path, metadata_stripped_at) values ($1, 'video', 'x/y.mp4', now())`, [sub.gbTestimony]),
      PERMISSION_DENIED,
    );
    await rejects(
      db.as(u.gb, `insert into public.media_assets (submission_id, kind, provider, provider_ref) values ($1, 'video', 'cloudflare_stream', 'abc')`, [sub.gbTestimony]),
      PERMISSION_DENIED,
    );
  });

  test('another contributor cannot delete my draft', async () => {
    const r = await db.as(u.other, 'delete from public.submissions where id = $1 returning id', [sub.gbTestimony]);
    assert.equal(r.length, 0);
  });
});

describe('storage', () => {
  test('contributors can upload only to their own folder for an editable submission', async () => {
    await db.as(u.gb, `insert into storage.objects (bucket_id, name) values ('quarantine', $1)`, [`${u.gb}/${sub.gbTestimony}/clip.mp4`]);
    await rejects(db.as(u.gb, `insert into storage.objects (bucket_id, name) values ('quarantine', $1)`, [`${u.any}/${sub.gbTestimony}/clip.mp4`]), PERMISSION_DENIED);
    await rejects(db.as(u.gb, `insert into storage.objects (bucket_id, name) values ('quarantine', $1)`, [`${u.gb}/${sub.anyWoman}/clip.mp4`]), PERMISSION_DENIED);
    await rejects(db.as(u.gb, `insert into storage.objects (bucket_id, name) values ('quarantine', $1)`, [`${u.gb}/not-a-uuid/clip.mp4`]), PERMISSION_DENIED);
    await rejects(db.as(u.gb, `insert into storage.objects (bucket_id, name) values ('review-media', $1)`, [`${u.gb}/${sub.gbTestimony}/clip.mp4`]), PERMISSION_DENIED);
    await rejects(db.as(ANON, `insert into storage.objects (bucket_id, name) values ('quarantine', 'a/b/c.mp4')`), PERMISSION_DENIED);
  });

  test('nobody but approvers can read stored files; quarantine is unreadable to clients', async () => {
    await db.owner(`insert into storage.objects (bucket_id, name) values ('review-media', 'r/clip.mp4'), ('consent-forms', 'c/form.pdf')`);
    assert.equal((await db.as(u.gb, 'select * from storage.objects')).length, 0);
    assert.equal((await db.as(ANON, 'select * from storage.objects')).length, 0);
    const seen = await db.as(u.approver, "select bucket_id from storage.objects where name in ('r/clip.mp4', 'c/form.pdf') order by bucket_id");
    assert.deepEqual(seen.map((r) => r.bucket_id), ['consent-forms', 'review-media']);
  });

  test('nobody can list or add to the public media bucket', async () => {
    await db.owner(`insert into storage.objects (bucket_id, name) values ('published-media', 'x/a.mp3')`);
    for (const who of [ANON, u.gb]) {
      assert.equal((await db.as(who, `select * from storage.objects where bucket_id = 'published-media'`)).length, 0);
      await rejects(db.as(who, `insert into storage.objects (bucket_id, name) values ('published-media', 'x/b.mp3')`), PERMISSION_DENIED);
    }
  });

  test('only published media is public; every bucket has size and type limits', async () => {
    const rows = await db.owner('select id, public, file_size_limit from storage.buckets order by id');
    assert.deepEqual(rows.map((r) => [r.id, r.public]), [['consent-forms', false], ['published-media', true], ['quarantine', false], ['review-media', false]]);
    assert.ok(rows.every((r) => Number(r.file_size_limit) > 0));
    // Video needs a cleaning service we don't have yet (docs/ROADMAP.md).
    const video = await db.owner(`select id from storage.buckets where array_to_string(allowed_mime_types, ',') like '%video/%'`);
    assert.deepEqual(video, []);
  });
});

describe('server access', () => {
  test('the server role can touch only what its functions need', async () => {
    const rows = await db.owner(`
      select c.relname as t, string_agg(p.priv, ',' order by p.priv) as privs
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      cross join (values ('DELETE'), ('INSERT'), ('SELECT'), ('UPDATE')) p(priv)
      where n.nspname = 'public' and c.relkind = 'r' and has_table_privilege('service_role', c.oid, p.priv)
      group by 1 order by 1`);
    assert.deepEqual(Object.fromEntries(rows.map((r) => [r.t, r.privs])), {
      consent_records: 'DELETE,SELECT', media_assets: 'DELETE,INSERT,SELECT,UPDATE',
      profiles: 'SELECT', submissions: 'DELETE,SELECT',
    });
  });

  test('rows pointing at stored files cannot be deleted directly', async () => {
    const id = await newSubmission(u.gb, 'testimony', 'GBR');
    const [m] = await db.as(SERVICE, `insert into public.media_assets (submission_id, kind, review_path) values ($1, 'audio', 'x.mp3') returning id`, [id]);
    assert.equal((await db.as(u.gb, 'delete from public.media_assets where id = $1 returning id', [m.id])).length, 0);
    assert.equal((await db.as(u.gb, 'delete from public.submissions where id = $1 returning id', [id])).length, 0);
    await db.as(SERVICE, 'delete from public.media_assets where id = $1', [m.id]);
    assert.equal((await db.as(u.gb, 'delete from public.submissions where id = $1 returning id', [id])).length, 1);
  });
});

describe('submitting and reviewing', () => {
  test('only the author can submit, and only when complete', async () => {
    await rejects(db.as(u.other, 'select public.submit_submission($1)', [sub.gbTestimony]), NOT_FOUND);
    await rejects(db.as(u.any, 'select public.submit_submission($1)', [sub.anyWoman]), CHECK_FAILED, /source link/);
    await db.as(u.gb, 'select public.submit_submission($1)', [sub.gbTestimony]);
    const [s] = await db.as(u.gb, 'select status from public.submissions where id = $1', [sub.gbTestimony]);
    assert.equal(s.status, 'submitted');
  });

  test('once submitted, the contributor can no longer edit', async () => {
    const r = await db.as(u.gb, `update public.testimony_details set title = 'Changed' where submission_id = $1 returning 1`, [sub.gbTestimony]);
    assert.equal(r.length, 0);
    await rejects(db.as(u.gb, 'select public.submit_submission($1)', [sub.gbTestimony]), INVALID_STATE);
  });

  test('contributors cannot review', async () => {
    await rejects(db.as(u.gb, `select public.review_submission($1, 'approved', null, $2)`, [sub.gbTestimony, FULL_CHECKLIST]), PERMISSION_DENIED);
  });

  test('rejecting or requesting changes needs a reason', async () => {
    await rejects(db.as(u.approver, `select public.review_submission($1, 'changes_requested', '  ')`, [sub.gbTestimony]), CHECK_FAILED);
  });

  test('changes requested: author and approver discuss, author edits and resubmits', async () => {
    await db.as(u.approver, `select public.review_submission($1, 'changes_requested', 'Please add a content warning.')`, [sub.gbTestimony]);
    await db.as(u.approver, `insert into public.review_comments (submission_id, body) values ($1, 'See the guidance on tags.')`, [sub.gbTestimony]);
    await db.as(u.gb, `insert into public.review_comments (submission_id, body) values ($1, 'Done, thanks.')`, [sub.gbTestimony]);
    await rejects(db.as(u.other, `insert into public.review_comments (submission_id, body) values ($1, 'Hi')`, [sub.gbTestimony]), PERMISSION_DENIED);
    assert.equal((await db.as(u.other, 'select * from public.review_comments')).length, 0);
    assert.equal((await db.as(u.gb, 'select * from public.review_comments')).length, 2);
    const [rev] = await db.as(u.gb, 'select decision, reason from public.reviews where submission_id = $1', [sub.gbTestimony]);
    assert.deepEqual(rev, { decision: 'changes_requested', reason: 'Please add a content warning.' });

    await db.as(u.gb, `update public.testimony_details set content_warnings = '{domestic_violence}' where submission_id = $1`, [sub.gbTestimony]);
    await rejects(
      db.as(u.gb, `update public.testimony_details set content_warnings = '{made_up_tag}' where submission_id = $1`, [sub.gbTestimony]),
      CHECK_FAILED,
    );
    await db.as(u.gb, 'select public.submit_submission($1)', [sub.gbTestimony]);
  });

  test('approving a testimony is blocked until consent form, stripped media and full checklist', async () => {
    await rejects(db.as(u.approver, `select public.review_submission($1, 'approved', null, $2)`, [sub.gbTestimony, FULL_CHECKLIST]), CHECK_FAILED, /consent form/);
    // The upload pipeline (service role) attaches the cleaned form and an upload not yet stripped.
    await db.as(SERVICE, `update public.consent_records set form_path = $2 where submission_id = $1`, [sub.gbTestimony, `${sub.gbTestimony}/form.pdf`]);
    const [m] = await db.as(SERVICE, `insert into public.media_assets (submission_id, kind, review_path, mime_type, bytes) values ($1, 'audio', 'r/a.mp3', 'audio/mpeg', 1000) returning id`, [sub.gbTestimony]);
    await rejects(db.as(u.approver, `select public.review_submission($1, 'approved', null, $2)`, [sub.gbTestimony, FULL_CHECKLIST]), CHECK_FAILED, /metadata/);
    await db.as(SERVICE, `update public.media_assets set metadata_stripped_at = now(), published_url = 'https://media.example.test/a' where id = $1`, [m.id]);
    await rejects(
      db.as(u.approver, `select public.review_submission($1, 'approved', null, $2)`, [sub.gbTestimony, { ...FULL_CHECKLIST, no_location_risk: false }]),
      CHECK_FAILED, /no_location_risk/,
    );
    await rejects(
      db.as(u.approver, `select public.review_submission($1, 'approved', null, $2)`, [sub.gbTestimony, { ...FULL_CHECKLIST, no_location_risk: 'true' }]),
      CHECK_FAILED,
    );
    await db.as(u.approver, `select public.review_submission($1, 'approved', null, $2)`, [sub.gbTestimony, FULL_CHECKLIST]);
  });

  test('rejection is final', async () => {
    await db.as(u.any, `insert into public.indicator_correction_details (submission_id, indicator_id, value, year, source_url)
                        values ($1, 'women-in-parliament', 23.5, 2024, 'https://example.test/source')`, [sub.anyIndicator]);
    await db.as(u.any, 'select public.submit_submission($1)', [sub.anyIndicator]);
    await rejects(db.as(u.approver, `select public.review_submission($1, 'rejected')`, [sub.anyIndicator]), CHECK_FAILED);
    await db.as(u.approver, `select public.review_submission($1, 'rejected', 'Source does not support the value.')`, [sub.anyIndicator]);
    await rejects(db.as(u.any, 'select public.submit_submission($1)', [sub.anyIndicator]), INVALID_STATE);
    await rejects(db.as(u.approver, 'select public.publish_submission($1)', [sub.anyIndicator]), INVALID_STATE);
  });
});

describe('publishing', () => {
  test('only approvers publish, and only approved items', async () => {
    await rejects(db.as(u.gb, 'select public.publish_submission($1)', [sub.gbTestimony]), PERMISSION_DENIED);
    await rejects(db.as(u.approver, 'select public.publish_submission($1)', [sub.anyWoman]), INVALID_STATE);
    await db.as(u.approver, 'select public.publish_submission($1)', [sub.gbTestimony]);
  });

  test('the public sees a sanitised copy only', async () => {
    const rows = await db.as(ANON, 'select * from public.publications where submission_id = any($1)', [Object.values(sub)]);
    assert.equal(rows.length, 1);
    const p = rows[0];
    assert.equal(p.iso3, 'GBR');
    assert.equal(p.content.attribution, null);
    assert.equal(p.content.anonymity, 'anonymous');
    assert.deepEqual(p.content.content_warnings, ['domestic_violence']);
    assert.deepEqual(p.content.media.map(({ kind, url, alt }) => ({ kind, url, alt })).sort((a, b) => a.kind.localeCompare(b.kind)), [
      { kind: 'audio', url: 'https://media.example.test/a', alt: null },
      { kind: 'video', url: 'https://vimeo.com/123456', alt: null },
    ]);
    const json = JSON.stringify(p);
    for (const secret of ['Placeholder curator', 'Email the curator', 'form.pdf', 'r/a.mp3', u.gb, u.approver]) {
      assert.ok(!json.includes(secret), `public copy leaks ${secret}`);
    }
    for (const key of ['lat', 'lng', 'place', 'curator_name', 'curator_org', 'public_name']) {
      assert.ok(!(key in p.content), `public testimony has ${key}`);
    }
  });

  test('anon still cannot read any private table', async () => {
    for (const t of ['submissions', 'testimony_details', 'consent_records', 'media_assets', 'reviews', 'review_comments', 'audit_log', 'profiles', 'invites']) {
      await rejects(db.as(ANON, `select * from public.${t}`), PERMISSION_DENIED);
    }
    await rejects(db.as(ANON, `insert into public.publications (submission_id, kind, iso3, version, content, visible_from) values ($1, 'testimony', 'GBR', 9, '{}', now())`, [sub.gbTestimony]), PERMISSION_DENIED);
  });

  test('a named testimony shows the chosen name; delayed publication stays hidden until its date', async () => {
    const id = await newSubmission(u.any, 'testimony', 'BRA');
    await addTestimony(u.any, id, { anonymity: 'first_name', public_name: 'Ana' });
    await db.as(u.any, `update public.submissions set publish_after = now() + interval '7 days' where id = $1`, [id]);
    await db.as(u.any,
      `insert into public.consent_records (submission_id, scope_where, consent_date, collected_by, withdrawal_instructions)
       values ($1, 'This website', current_date, 'Curator', 'Ask the curator')`, [id]);
    await db.as(u.any, 'select public.submit_submission($1)', [id]);
    await db.as(SERVICE, `update public.consent_records set form_path = 'f.pdf' where submission_id = $1`, [id]);
    await db.as(u.approver, `select public.review_submission($1, 'approved', null, $2)`, [id, FULL_CHECKLIST]);
    await db.as(u.approver, 'select public.publish_submission($1)', [id]);

    assert.equal((await db.as(ANON, 'select * from public.publications where submission_id = $1', [id])).length, 0);
    const [hist] = await db.as(u.approver, 'select content from public.publications where submission_id = $1', [id]);
    assert.equal(hist.content.attribution, 'Ana');
    await db.owner(`update public.publications set visible_from = now() - interval '1 minute' where submission_id = $1`, [id]);
    assert.equal((await db.as(ANON, 'select * from public.publications where submission_id = $1', [id])).length, 1);
    sub.anyTestimony = id;
  });

  test('approver corrections stay private until republished as a new version', async () => {
    await db.as(u.approver, `update public.testimony_details set title = 'Corrected title' where submission_id = $1`, [sub.gbTestimony]);
    let pub = await db.as(ANON, 'select version, content from public.publications where submission_id = $1', [sub.gbTestimony]);
    assert.deepEqual(pub.map((r) => [r.version, r.content.title]), [[1, 'Placeholder title']]);
    await db.as(u.approver, 'select public.publish_submission($1)', [sub.gbTestimony]);
    pub = await db.as(ANON, 'select version, content from public.publications where submission_id = $1', [sub.gbTestimony]);
    assert.deepEqual(pub.map((r) => [r.version, r.content.title]), [[2, 'Corrected title']]);
    const hist = await db.as(u.approver, 'select version from public.publications where submission_id = $1 order by version', [sub.gbTestimony]);
    assert.deepEqual(hist.map((r) => r.version), [1, 2]);
  });

  test('contributors cannot edit a published item', async () => {
    const r = await db.as(u.gb, `update public.testimony_details set title = 'x' where submission_id = $1 returning 1`, [sub.gbTestimony]);
    assert.equal(r.length, 0);
  });
});

describe('publishing media', () => {
  const publish = () => db.as(u.approver, 'select public.publish_submission($1)', [sub.gbTestimony]);
  const live = async () => (await db.as(ANON, 'select content from public.publications where submission_id = $1', [sub.gbTestimony]))[0]?.content;
  const toRemove = async () => (await db.as(SERVICE, 'select id from public.media_to_unpublish(50)')).map((r) => r.id).filter((id) => Object.values(media).includes(id));
  const media = {};

  test('publishing waits until every file is copied and every picture described', async () => {
    const [m] = await db.as(SERVICE, `insert into public.media_assets (submission_id, kind, review_path, metadata_stripped_at) values ($1, 'image', 'r/p.jpg', now()) returning id`, [sub.gbTestimony]);
    media.image = m.id;
    await rejects(publish(), CHECK_FAILED, /Describe every picture/);
    await rejects(db.as(u.gb, 'select public.check_publishable($1)', [sub.gbTestimony]), PERMISSION_DENIED);
    assert.equal((await db.as(u.gb, `update public.media_assets set alt_text = 'x' where id = $1 returning 1`, [m.id])).length, 0);
    await db.as(u.approver, `update public.media_assets set alt_text = 'A window' where id = $1`, [m.id]);
    await rejects(db.as(u.approver, `update public.media_assets set published_url = 'https://x.test' where id = $1`, [m.id]), PERMISSION_DENIED);
    await db.as(u.approver, 'select public.check_publishable($1)', [sub.gbTestimony]);
    await rejects(publish(), CHECK_FAILED, /not been copied/);
    await db.as(SERVICE, `update public.media_assets set provider = 'supabase', provider_ref = 'p/1.jpg', published_url = 'https://media.example.test/p', copied_at = now() where id = $1`, [m.id]);
    assert.deepEqual(await toRemove(), [], 'a fresh copy is given time to be published');
    await publish();
    assert.ok((await live()).media.some((x) => x.id === media.image && x.alt === 'A window'));
  });

  test('audio only leaves out pictures and video, and their copies are then removed', async () => {
    await db.owner(`update public.media_assets set copied_at = now() - interval '1 hour' where id = $1`, [media.image]);
    assert.deepEqual(await toRemove(), []);
    await db.as(u.approver, 'update public.testimony_details set audio_only = true where submission_id = $1', [sub.gbTestimony]);
    await publish();
    assert.deepEqual((await live()).media.map((x) => x.kind), ['audio']);
    assert.deepEqual(await toRemove(), [media.image]);
    await db.as(u.approver, 'update public.testimony_details set audio_only = false where submission_id = $1', [sub.gbTestimony]);
    await publish();
    assert.deepEqual(await toRemove(), []);
  });

  test('public access ends the moment consent does, and nothing can be republished', async () => {
    const until = (sql) => db.as(u.approver, `update public.consent_records set consent_date = current_date - 9, scope_until = ${sql} where submission_id = $1`, [sub.gbTestimony]);
    await until('current_date + 1');
    assert.ok(await live());
    await until('current_date - 2');
    assert.equal(await live(), undefined);
    assert.deepEqual(await toRemove(), [media.image]);
    await rejects(publish(), CHECK_FAILED, /consent has ended/);
    await until('null');
    assert.ok(await live());
  });

  test('withdrawn media is removed without waiting, and clients cannot ask for the list', async () => {
    await db.owner('update public.media_assets set copied_at = now() where id = $1', [media.image]);
    for (const who of [ANON, u.gb, u.approver]) await rejects(db.as(who, 'select * from public.media_to_unpublish()'), PERMISSION_DENIED);
  });
});

describe('withdrawal', () => {
  test('a withdrawal needs a reason and removes public access at once', async () => {
    await rejects(db.as(u.gb, `select public.withdraw_submission($1, '')`, [sub.gbTestimony]), CHECK_FAILED);
    await rejects(db.as(u.other, `select public.withdraw_submission($1, 'Not mine')`, [sub.gbTestimony]), NOT_FOUND);
    await db.as(u.gb, `select public.withdraw_submission($1, 'Speaker asked to withdraw')`, [sub.gbTestimony]);
    assert.equal((await db.as(ANON, 'select * from public.publications where submission_id = $1', [sub.gbTestimony])).length, 0);
    assert.equal((await db.as(SERVICE, 'select m.id from public.media_to_unpublish(50) m join public.media_assets a on a.id = m.id where a.submission_id = $1', [sub.gbTestimony])).length, 1);
    // History is kept for approvers.
    assert.equal((await db.as(u.approver, 'select * from public.publications where submission_id = $1', [sub.gbTestimony])).length, 5);
    const [s] = await db.as(u.approver, 'select status, withdrawal_reason from public.submissions where id = $1', [sub.gbTestimony]);
    assert.deepEqual(s, { status: 'withdrawn', withdrawal_reason: 'Speaker asked to withdraw' });
  });

  test('withdrawn is final', async () => {
    await rejects(db.as(u.gb, `select public.withdraw_submission($1, 'again')`, [sub.gbTestimony]), INVALID_STATE);
    await rejects(db.as(u.approver, 'select public.publish_submission($1)', [sub.gbTestimony]), INVALID_STATE);
    await rejects(db.as(u.gb, `insert into public.review_comments (submission_id, body) values ($1, 'Hi')`, [sub.gbTestimony]), PERMISSION_DENIED);
  });

  test('an approver can withdraw on the speaker’s behalf', async () => {
    await db.as(u.approver, `select public.withdraw_submission($1, 'Speaker contacted the curator')`, [sub.anyTestimony]);
    assert.equal((await db.as(ANON, 'select * from public.publications where submission_id = any($1)', [Object.values(sub)])).length, 0);
  });
});

describe('suspended contributors', () => {
  test('a suspended contributor loses access but can still withdraw their own work', async () => {
    sub.otherWoman = await newSubmission(u.other, 'notable_woman', 'IND');
    await db.as(u.approver, `update public.profiles set status = 'suspended' where id = $1`, [u.other]);
    await rejects(newSubmission(u.other, 'notable_woman', 'IND'), PERMISSION_DENIED);
    assert.equal((await db.as(u.other, 'select * from public.submissions')).length, 0);
    await rejects(db.as(u.other, 'select public.submit_submission($1)', [sub.otherWoman]), NOT_FOUND);
    await db.as(u.other, `select public.withdraw_submission($1, 'Changed my mind')`, [sub.otherWoman]);
  });
});

describe('previews and notifications', () => {
  test('only approvers can preview, and the preview matches what is published', async () => {
    await rejects(db.as(u.gb, 'select public.preview_submission($1)', [sub.gbTestimony]), PERMISSION_DENIED);
    await rejects(db.as(ANON, 'select public.preview_submission($1)', [sub.gbTestimony]), PERMISSION_DENIED);
    const [p] = await db.as(u.approver, 'select public.preview_submission($1) as c', [sub.gbTestimony]);
    const [live] = await db.as(u.approver, 'select content from public.publications where submission_id = $1 order by version desc limit 1', [sub.gbTestimony]);
    assert.deepEqual(p.c, live.content);
  });

  test('each change tells the right people, never the person who made it', async () => {
    const who = Object.fromEntries(Object.entries(u).map(([k, id]) => [id, k]));
    const rows = await db.owner('select event, recipient_id from public.notifications where submission_id = $1 order by id', [sub.gbTestimony]);
    // On the hosted database, real approvers are queued too: look at test accounts only.
    const got = rows.filter((r) => who[r.recipient_id]).map((r) => `${r.event}:${who[r.recipient_id]}`).sort();
    assert.deepEqual(got, [
      'approved:gb', 'changes_requested:gb', 'published:gb',
      'submitted:approver', 'submitted:approver', 'submitted:approver2', 'submitted:approver2',
      'withdrawn:approver', 'withdrawn:approver2',
    ]);
  });

  test('withdrawing a draft nobody has seen tells no one', async () => {
    assert.equal((await db.owner('select 1 from public.notifications where submission_id = $1', [sub.otherWoman])).length, 0);
  });

  test('clients cannot read, claim or finish notifications', async () => {
    for (const who of [ANON, u.gb, u.approver]) {
      await rejects(db.as(who, 'select * from public.notifications'), PERMISSION_DENIED);
      await rejects(db.as(who, 'select * from public.claim_notifications()'), PERMISSION_DENIED);
      await rejects(db.as(who, 'select public.finish_notification(1, true)'), PERMISSION_DENIED);
    }
  });

  test('each notification is handed out once, retried on failure, and dropped when stale', async () => {
    // Only the test accounts' rows take part, whatever else is waiting (all rolled back).
    await db.owner('delete from public.notifications where recipient_id <> all($1)', [Object.values(u)]);
    await db.owner("update public.notifications set created_at = now() - interval '2 days' where event = 'withdrawn'");
    const first = await db.as(SERVICE, 'select * from public.claim_notifications(50)');
    assert.ok(first.length > 0 && first.every((r) => r.email.includes('@') && r.event !== 'withdrawn'));
    const again = await db.as(SERVICE, 'select * from public.claim_notifications(50)');
    assert.ok(!again.some((r) => first.some((x) => x.id === r.id))); // others may be queued meanwhile
    const [a, b] = first;
    await db.as(SERVICE, 'select public.finish_notification($1, true)', [a.id]);
    for (let i = 0; i < 3; i++) {
      await db.as(SERVICE, 'select public.finish_notification($1, false)', [b.id]);
      await db.as(SERVICE, 'select * from public.claim_notifications(50)');
    }
    const rows = await db.owner('select id, state from public.notifications where id = any($1)', [[a.id, b.id]]);
    assert.deepEqual(Object.fromEntries(rows.map((r) => [r.id, r.state])), { [a.id]: 'sent', [b.id]: 'failed' });
    assert.equal((await db.owner("select 1 from public.notifications where event = 'withdrawn' and state <> 'expired'")).length, 0);
  });
});

describe('support services', () => {
  test('anyone reads; only approvers write', async () => {
    await rejects(db.as(u.gb, `insert into public.support_services (iso3, name, url) values ('GBR', 'X', 'https://example.test')`), PERMISSION_DENIED);
    await rejects(db.as(ANON, `insert into public.support_services (iso3, name, url) values ('GBR', 'X', 'https://example.test')`), PERMISSION_DENIED);
    await db.as(u.approver, `insert into public.support_services (iso3, name, url) values ('GBR', 'Example service', 'https://example.test')`);
    assert.equal((await db.as(ANON, 'select * from public.support_services where name = \'Example service\'')).length, 1);
  });
});

describe('complaints', () => {
  const send = (who, ...args) => db.as(who, 'select public.submit_complaint($1, $2, $3, $4) as ref', args);
  let ref;

  test('anyone can send one, and gets only a reference back', async () => {
    [{ ref }] = await send(ANON, 'complaint', '  Test message ', ' ', 'me@example.test');
    assert.match(ref, /^[0-9A-F]{10}$/);
    await rejects(send(ANON, 'complaint', '   ', null, null), CHECK_FAILED);
    await rejects(send(ANON, 'other', 'x', null, null), CHECK_FAILED);
    await rejects(db.as(ANON, "insert into public.complaints (reference, kind, message) values ('X', 'complaint', 'x')"), PERMISSION_DENIED);
  });

  test('only approvers read, record progress and delete; the message cannot be changed', async () => {
    const mine = 'select * from public.complaints where reference = $1';
    await rejects(db.as(ANON, mine, [ref]), PERMISSION_DENIED);
    assert.equal((await db.as(u.any, mine, [ref])).length, 0);
    const close = 'update public.complaints set acknowledged_at = now() where reference = $1 returning id';
    assert.equal((await db.as(u.any, close, [ref])).length, 0);
    assert.equal((await db.as(u.any, 'delete from public.complaints where reference = $1 returning id', [ref])).length, 0);
    const [row] = await db.as(u.approver, mine, [ref]);
    assert.deepEqual([row.message, row.name, row.contact], ['Test message', null, 'me@example.test']);
    assert.equal((await db.as(u.approver, close, [ref])).length, 1);
    await rejects(db.as(u.approver, "update public.complaints set message = 'x' where reference = $1", [ref]), PERMISSION_DENIED);
    assert.equal((await db.as(u.approver, 'delete from public.complaints where reference = $1 returning id', [ref])).length, 1);
    assert.equal((await db.owner("select 1 from public.audit_log where table_name = 'complaints'")).length, 0);
  });

  test('a flood is stopped', async () => {
    await db.owner("insert into public.complaints (reference, kind, message) select 'flood' || n, 'complaint', 'x' from generate_series(1, 30) n");
    await rejects(send(ANON, 'complaint', 'one more', null, null), 'PT429');
    await db.owner("update public.complaints set received_at = now() - interval '2 hours'");
    assert.equal((await send(ANON, 'complaint', 'later', null, null)).length, 1);
  });
});

describe('abandoned uploads', () => {
  test('only originals left for a day are listed, and only for the server', async () => {
    await db.owner(`insert into storage.objects (bucket_id, name, created_at) values
      ('quarantine', 'rls-test/old', now() - interval '25 hours'), ('quarantine', 'rls-test/new', now()),
      ('review-media', 'rls-test/reviewed', now() - interval '25 hours')`);
    const paths = (await db.as(SERVICE, 'select path from public.abandoned_uploads()')).map((r) => r.path);
    assert.deepEqual(paths.filter((p) => p.startsWith('rls-test/')), ['rls-test/old']);
    for (const who of [ANON, u.gb, u.approver]) await rejects(db.as(who, 'select * from public.abandoned_uploads()'), PERMISSION_DENIED);
  });
});

describe('audit log', () => {
  test('records who did what, with previous values', async () => {
    const rows = await db.as(u.approver,
      `select actor_id, action, old_values ->> 'status' as old_status, new_values ->> 'status' as new_status
       from public.audit_log where table_name = 'submissions' and row_id = $1 order by id`, [sub.gbTestimony]);
    assert.equal(rows[0].action, 'insert');
    assert.equal(rows[0].actor_id, u.gb);
    const transitions = rows.filter((r) => r.old_status !== r.new_status).map((r) => `${r.old_status}->${r.new_status}`);
    assert.deepEqual(transitions, [
      'null->draft', 'draft->submitted', 'submitted->changes_requested', 'changes_requested->submitted',
      'submitted->approved', 'approved->published', 'published->withdrawn',
    ]);
    const approved = rows.find((r) => r.new_status === 'approved' && r.old_status === 'submitted');
    assert.equal(approved.actor_id, u.approver);
  });

  test('only approvers can read it', async () => {
    assert.equal((await db.as(u.gb, 'select * from public.audit_log')).length, 0);
    await rejects(db.as(ANON, 'select * from public.audit_log'), PERMISSION_DENIED);
  });

  test('nobody can change or delete entries, not even the service role or owner', async () => {
    await rejects(db.as(u.approver, 'delete from public.audit_log'), PERMISSION_DENIED);
    await rejects(db.as(u.approver, `update public.audit_log set action = 'insert'`), PERMISSION_DENIED);
    await rejects(db.as(SERVICE, 'delete from public.audit_log'), PERMISSION_DENIED);
    await rejects(db.as(SERVICE, `update public.audit_log set actor_id = null`), PERMISSION_DENIED);
    await rejects(db.owner('delete from public.audit_log'), PERMISSION_DENIED);
    await rejects(db.owner('truncate public.audit_log'), PERMISSION_DENIED);
  });
});
