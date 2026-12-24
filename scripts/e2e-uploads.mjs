// End-to-end check of sign-in, access rules and the server functions on the
// hosted project, as a temporary contributor who is deleted afterwards.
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
let uid;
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
} finally {
  if (sid) {
    for (const [bucket, folder] of [['quarantine', `${uid}/${sid}`], ['review-media', sid], ['consent-forms', sid]]) {
      const files = (await admin.storage.from(bucket).list(folder)).data ?? [];
      if (files.length) await admin.storage.from(bucket).remove(files.map((f) => `${folder}/${f.name}`));
    }
    await admin.from('submissions').delete().eq('id', sid);
  }
  if (uid) must(await admin.auth.admin.deleteUser(uid));
  await pg.end();
  console.log('ok  temporary account removed');
}
