// Publishes a testimony with its files, and removes public copies.
//
//   { action: 'publish', submission_id }   approvers only
//   { action: 'cleanup' }                  anyone, including the hourly job
//
// `cleanup` needs no sign-in: it takes no input, reveals nothing, and deletes
// only what the database lists as no longer allowed to be public (withdrawn,
// consent ended, or dropped from the published version), and originals left in
// quarantine for a day because an upload was cut off.
import { withSupabase } from 'npm:@supabase/server@1.10.0';
import { currentProvider, PROVIDERS } from '../_shared/media.mjs';
import { EXTENSION } from '../_shared/strip.mjs';

const fail = (error: string, status = 400) => Response.json({ error }, { status });
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const UNPUBLISHED = { provider: null, provider_ref: null, published_url: null, copied_at: null };

// deno-lint-ignore no-explicit-any
type Ctx = any;

/** Database rules explain themselves (code 23514 and friends); anything else is unexpected. */
const refused = (e: { code?: string; message: string }) => {
  if (['23514', '22023', 'P0002'].includes(e.code ?? '')) return fail(e.message);
  if (e.code === '42501') return fail('Only an approver can publish.', 403);
  throw new Error(`database error ${e.code}`);
};

/** Delete a public copy, then forget it. In this order, a failure is retried by the next clean-up. */
async function unpublish(admin: Ctx, m: { id: string; provider: string; provider_ref: string }) {
  await PROVIDERS[m.provider as keyof typeof PROVIDERS](admin).remove(m.provider_ref);
  const { error } = await admin.from('media_assets').update(UNPUBLISHED).eq('id', m.id).eq('provider_ref', m.provider_ref);
  if (error) throw new Error(`could not record the removal (${error.code})`);
}

async function publish(ctx: Ctx, id: string) {
  if (!UUID.test(id)) return fail('Submission not found.', 404);
  // Runs as the signed-in user, so the database checks that they are an approver.
  const ready = await ctx.supabase.rpc('check_publishable', { p_id: id });
  if (ready.error) return refused(ready.error);

  const admin = ctx.supabaseAdmin;
  const [files, details] = await Promise.all([
    admin.from('media_assets').select('id, kind, review_path, mime_type').eq('submission_id', id)
      .not('review_path', 'is', null).is('published_url', null),
    ctx.supabase.from('testimony_details').select('audio_only').eq('submission_id', id).maybeSingle(),
  ]);
  if (files.error || details.error) throw new Error('could not list files');

  const name = currentProvider((k: string) => Deno.env.get(k));
  const provider = PROVIDERS[name as keyof typeof PROVIDERS](admin);
  const copied: { id: string; provider: string; provider_ref: string }[] = [];
  try {
    for (const m of files.data) {
      if (details.data?.audio_only && m.kind !== 'audio') continue;
      const file = await admin.storage.from('review-media').download(m.review_path);
      if (file.error) throw new Error('could not read a reviewed file');
      // Random, so an address says nothing about the submission and can't be guessed.
      const ref = `${crypto.randomUUID()}.${EXTENSION[m.mime_type as keyof typeof EXTENSION]}`;
      // Recorded before copying, so clean-up knows about it if this stops half way.
      const start = await admin.from('media_assets').update({ provider: name, provider_ref: ref, copied_at: new Date().toISOString() }).eq('id', m.id);
      if (start.error) throw new Error(`could not record the copy (${start.error.code})`);
      copied.push({ id: m.id, provider: name, provider_ref: ref });
      const url = await provider.put(ref, file.data, m.mime_type);
      const done = await admin.from('media_assets').update({ published_url: url }).eq('id', m.id);
      if (done.error) throw new Error(`could not record the copy (${done.error.code})`);
    }
    const { error } = await ctx.supabase.rpc('publish_submission', { p_id: id });
    if (!error) return Response.json({ ok: true });
    for (const m of copied) await unpublish(admin, m);
    return refused(error);
  } catch (e) {
    // Best effort: clean-up removes anything left after 15 minutes.
    for (const m of copied) await unpublish(admin, m).catch(() => {});
    throw e;
  }
}

async function cleanup(admin: Ctx) {
  const { data, error } = await admin.rpc('media_to_unpublish');
  if (error) throw new Error(`could not list copies to remove (${error.code})`);
  let failed = 0;
  for (const m of data) {
    try { await unpublish(admin, m); } catch (e) {
      failed++;
      console.error('media: clean-up', e instanceof Error ? e.message : 'unknown error');
    }
  }
  const old = await admin.rpc('abandoned_uploads');
  if (old.error) throw new Error(`could not list abandoned uploads (${old.error.code})`);
  if (old.data.length) {
    const gone = await admin.storage.from('quarantine').remove(old.data.map((f: { path: string }) => f.path));
    if (gone.error) { failed++; console.error('media: could not delete abandoned uploads'); }
  }
  return failed ? fail('Some files could not be removed yet.', 500) : Response.json({ ok: true });
}

export default {
  fetch: withSupabase({ auth: ['user', 'none'] }, async (req, ctx) => {
    if (req.method !== 'POST') return fail('Use POST', 405);
    const body = await req.json().catch(() => null);
    try {
      if (body?.action === 'cleanup') return await cleanup(ctx.supabaseAdmin);
      if (!ctx.userClaims?.id) return fail('Sign in first.', 401);
      if (body?.action === 'publish') return await publish(ctx, String(body.submission_id ?? ''));
      return fail('Unknown action.');
    } catch (e) {
      console.error('media:', e instanceof Error ? e.message : 'unknown error');
      return fail('Something went wrong on the server. Try again.', 500);
    }
  }),
};
