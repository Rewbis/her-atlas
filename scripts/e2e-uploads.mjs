// End-to-end check of sign-in, access rules and the server functions on the
// hosted project, as a temporary contributor and approver who are deleted
// afterwards. A placeholder testimony is public for a few seconds.
// Run with: npm run test:e2e
// Leaves a few audit-log rows (the log is append-only) for an example.test address.
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { connect } from './db.mjs';

const { VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: pub, SUPABASE_SECRET_KEY: secret } = process.env;
const opts = { auth: { persistSession: false } };
const admin = createClient(url, secret, opts);
const me = createClient(url, pub, opts);
const pg = await connect();
const email = `e2e-${Date.now()}@example.test`;
const boss = createClient(url, pub, opts);
let uid;
let bossId;
let sid;
const step = (m) => console.log(`ok  ${m}`);
const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
const call = async (name, body) => {
  const { data, error } = await me.functions.invoke(name, { body });
  return error ? { status: error.context.status, ...(await error.context.json()) } : { status: 200, ...data };
};

const SECRET = 'SECRET-51.5074N';
const seg = (m, d) => Buffer.concat([Buffer.from([0xff, m, (d.length + 2) >> 8, (d.length + 2) & 255]), d]);
const jpeg = Buffer.concat([
  Buffer.from([0xff, 0xd8]), seg(0xe1, Buffer.from(`Exif\0\0${SECRET}`)), seg(0xfe, Buffer.from(SECRET)),
  seg(0xdb, Buffer.alloc(65)), Buffer.from([0xff, 0xda, 0, 4, 1, 2, 5, 6, 7, 0xff, 0xd9]),
]);
const put = async (body, contentType = 'image/jpeg') => {
  const path = `${uid}/${sid}/${crypto.randomUUID()}`;
  return { path, ...(await me.storage.from('quarantine').upload(path, body, { contentType })) };
};
const listed = async (bucket, folder) => must(await admin.storage.from(bucket).list(folder)).length;

try {
  uid = must(await admin.auth.admin.createUser({ email, email_confirm: true })).user.id;
  const link = must(await admin.auth.admin.generateLink({ type: 'magiclink', email }));
  must(await me.auth.verifyOtp({ type: 'magiclink', token_hash: link.properties.hashed_token }));
  assert.ok((await me.from('submissions').insert({ kind: 'testimony', iso3: 'GBR' })).error);
  step('signed in, but no access without an invite');

  await pg.query(`insert into public.profiles (id, email, country_scope) values ($1, $2, '{GBR}')`, [uid, email]);
  assert.ok((await me.from('submissions').insert({ kind: 'testimony', iso3: 'FRA' })).error);
  sid = must(await me.from('submissions').insert({ kind: 'testimony', iso3: 'GBR' }).select('id').single()).id;
  must(await me.from('testimony_details').upsert({ submission_id: sid, title: 'E2E test', language: 'en' }));
  step('contributor can draft inside their country only');

  assert.equal((await call('invite', { email: 'nobody@example.test' })).status, 403);
  step('contributor cannot send invites');

  const a = await put(jpeg);
  must(a);
  assert.ok((await me.storage.from('quarantine').download(a.path)).error);
  assert.equal((await call('uploads', { action: 'process', submission_id: sid, path: a.path, purpose: 'media' })).status, 200);
  const [m] = must(await me.from('media_assets').select('*').eq('submission_id', sid));
  const stored = Buffer.from(await must(await admin.storage.from('review-media').download(m.review_path)).arrayBuffer());
  assert.ok(m.metadata_stripped_at && !stored.includes(SECRET) && jpeg.includes(SECRET));
  assert.ok((await me.storage.from('review-media').download(m.review_path)).error);
  step('photo cleaned; contributor cannot read quarantine or review files');

  assert.ok((await put(Buffer.from('video'), 'video/mp4')).error);
  const bad = await put(Buffer.from('<html>not a photo, whatever it says</html>'));
  assert.equal((await call('uploads', { action: 'process', submission_id: sid, path: bad.path, purpose: 'media' })).status, 422);
  step('video and disguised files refused');

  const [cutOff, recent] = [await put(jpeg), await put(jpeg)];
  must(cutOff); must(recent);
  await pg.query("update storage.objects set created_at = now() - interval '25 hours' where bucket_id = 'quarantine' and name = $1", [cutOff.path]);
  assert.equal((await call('media', { action: 'cleanup' })).status, 200);
  assert.deepEqual((await admin.storage.from('quarantine').list(`${uid}/${sid}`)).data.map((f) => f.name), [recent.path.split('/').at(-1)]);
  must(await admin.storage.from('quarantine').remove([recent.path]));
  step('an upload abandoned for a day is deleted; a recent one is left alone');

  const early = await put(jpeg);
  assert.equal((await call('uploads', { action: 'process', submission_id: sid, path: early.path, purpose: 'consent' })).status, 400);
  must(await me.from('consent_records').insert({ submission_id: sid, scope_where: 'x', consent_date: '2026-01-01', collected_by: 'x', withdrawal_instructions: 'x' }));
  for (let i = 0; i < 2; i++) {
    const c = await put(jpeg);
    assert.equal((await call('uploads', { action: 'process', submission_id: sid, path: c.path, purpose: 'consent' })).status, 200);
  }
  assert.equal(await listed('consent-forms', sid), 1);
  assert.equal(await listed('quarantine', `${uid}/${sid}`), 0);
  step('consent form stored, replaced cleanly, quarantine emptied');

  assert.equal((await call('uploads', { action: 'remove_media', media_id: m.id })).status, 200);
  assert.equal(await listed('review-media', sid), 0);
  assert.equal((await call('uploads', { action: 'delete_draft', submission_id: sid })).status, 200);
  assert.equal(await listed('consent-forms', sid), 0);
  assert.equal(must(await me.from('submissions').select('id')).length, 0);
  sid = undefined;
  step('removing media and deleting the draft deletes the files');

  // ---------- Publish and withdraw a testimony with a picture ----------
  const bossEmail = `approver-${email}`;
  bossId = must(await admin.auth.admin.createUser({ email: bossEmail, email_confirm: true })).user.id;
  await pg.query(`insert into public.profiles (id, email, role) values ($1, $2, 'approver')`, [bossId, bossEmail]);
  const bossLink = must(await admin.auth.admin.generateLink({ type: 'magiclink', email: bossEmail }));
  must(await boss.auth.verifyOtp({ type: 'magiclink', token_hash: bossLink.properties.hashed_token }));
  const media = async (who, body) => {
    const { error } = await who.functions.invoke('media', { body });
    return error ? { status: error.context.status, ...(await error.context.json()) } : { status: 200 };
  };
  const rpc = async (who, name, args) => must(await who.rpc(name, args));

  sid = must(await me.from('submissions').insert({ kind: 'testimony', iso3: 'GBR' }).select('id').single()).id;
  must(await me.from('testimony_details').insert({ submission_id: sid, title: 'PLACEHOLDER end-to-end test', transcript: 'Placeholder', language: 'en' }));
  must(await me.from('consent_records').insert({ submission_id: sid, scope_where: 'x', consent_date: '2026-01-01', collected_by: 'x', withdrawal_instructions: 'x' }));
  for (const purpose of ['consent', 'media']) {
    const f = await put(jpeg);
    assert.equal((await call('uploads', { action: 'process', submission_id: sid, path: f.path, purpose })).status, 200);
  }
  must(await me.from('media_assets').update({ alt_text: 'A placeholder' }).eq('submission_id', sid).select('id').single());
  await rpc(me, 'submit_submission', { p_id: sid });
  const checklist = Object.fromEntries(['consent_attached', 'anonymity_honoured', 'metadata_stripped', 'transcript_matches_media', 'no_unconsented_third_parties', 'no_location_risk'].map((k) => [k, true]));
  await rpc(boss, 'review_submission', { p_id: sid, p_decision: 'approved', p_checklist: checklist });
  assert.ok((await boss.rpc('publish_submission', { p_id: sid })).error, 'publishing without copying the files must fail');
  assert.equal((await media(me, { action: 'publish', submission_id: sid })).status, 403);
  assert.deepEqual(await media(boss, { action: 'publish', submission_id: sid }), { status: 200 });
  const anon = createClient(url, pub, opts);
  const [live] = must(await anon.from('publications').select('content').eq('submission_id', sid));
  const address = live.content.media[0].url;
  const seen = await fetch(address);
  assert.equal(seen.status, 200);
  assert.ok(!Buffer.from(await seen.arrayBuffer()).includes(SECRET));
  assert.ok(!address.includes(sid) && !address.includes(uid));
  assert.equal(must(await anon.storage.from('published-media').list()).length, 0);
  assert.equal((await media(anon, { action: 'cleanup' })).status, 200);
  assert.equal((await fetch(address)).status, 200, 'clean-up must leave live files alone');
  step(`only an approver can publish; the picture is public (cache: ${seen.headers.get('cache-control')}, ${seen.headers.get('cf-cache-status')})`);

  await rpc(me, 'withdraw_submission', { p_id: sid, p_reason: 'e2e' });
  assert.equal(must(await anon.from('publications').select('id').eq('submission_id', sid)).length, 0);
  const withdrawn = Date.now();
  assert.equal((await media(me, { action: 'cleanup' })).status, 200);
  assert.equal((await fetch(`${address}?fresh=${withdrawn}`)).ok, false, 'the stored public copy must be gone');
  const [after] = must(await boss.from('media_assets').select('provider_ref, published_url, review_path').eq('submission_id', sid));
  assert.ok(!after.published_url && !after.provider_ref && after.review_path);
  while ((await fetch(address)).ok) {
    assert.ok(Date.now() - withdrawn < 90_000, 'the old address still works after 90 seconds');
    await new Promise((r) => setTimeout(r, 3000));
  }
  step(`withdrawing hides the testimony at once and deletes the public file (old address dead within ${Math.ceil((Date.now() - withdrawn) / 1000)} s)`);
} finally {
  if (sid) {
    for (const [bucket, folder] of [['quarantine', `${uid}/${sid}`], ['review-media', sid], ['consent-forms', sid]]) {
      const files = (await admin.storage.from(bucket).list(folder)).data ?? [];
      if (files.length) await admin.storage.from(bucket).remove(files.map((f) => `${folder}/${f.name}`));
    }
    const copies = (await pg.query('select provider_ref from public.media_assets where submission_id = $1 and provider_ref is not null', [sid])).rows;
    if (copies.length) await admin.storage.from('published-media').remove(copies.map((c) => c.provider_ref));
    await pg.query('delete from public.publications where submission_id = $1', [sid]);
    await admin.from('submissions').delete().eq('id', sid);
  }
  if (uid) must(await admin.auth.admin.deleteUser(uid));
  if (bossId) must(await admin.auth.admin.deleteUser(bossId));
  await pg.end();
  console.log('ok  temporary accounts removed');
}
