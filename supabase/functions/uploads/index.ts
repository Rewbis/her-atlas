// Cleans uploaded files and manages stored ones.
//
//   { action: 'process', submission_id, path, purpose: 'media' | 'consent' }
//   { action: 'remove_media', media_id }
//   { action: 'delete_draft', submission_id }
//
// The browser uploads to the private `quarantine` bucket, then calls `process`.
// The original is deleted from quarantine whether or not cleaning succeeds.
// Reads run as the signed-in user, so database rules decide what they can see.
import { withSupabase } from 'npm:@supabase/server@1.10.0';
import { PROVIDERS } from '../_shared/media.mjs';
import { EXTENSION, RefusedFile, strip } from '../_shared/strip.mjs';

const fail = (error: string, status = 400) => Response.json({ error }, { status });
const CONSENT_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// deno-lint-ignore no-explicit-any
type Ctx = any;

/** The submission, if the caller may change it now (same rule as app.can_edit_submission). */
async function editable(ctx: Ctx, id: string) {
  if (!UUID.test(id)) return null;
  const { data: s } = await ctx.supabase.from('submissions').select('id, kind, status, author_id').eq('id', id).maybeSingle();
  if (!s) return null;
  if (s.author_id === ctx.userClaims.id && ['draft', 'changes_requested'].includes(s.status)) return s;
  const { data: me } = await ctx.supabase.from('profiles').select('role, status').eq('id', ctx.userClaims.id).maybeSingle();
  const approver = me?.role === 'approver' && me.status === 'active';
  return approver && !['rejected', 'withdrawn'].includes(s.status) ? s : null;
}

async function removeFiles(ctx: Ctx, bucket: string, paths: string[]) {
  if (!paths.length) return;
  const { error } = await ctx.supabaseAdmin.storage.from(bucket).remove(paths);
  if (error) throw new Error(`could not delete from ${bucket}`);
}

async function process(ctx: Ctx, body: Ctx) {
  const id = String(body.submission_id ?? '');
  const path = String(body.path ?? '');
  const parts = path.split('/');
  if (parts.length !== 3 || parts[0] !== ctx.userClaims.id || parts[1] !== id || !parts[2]) return fail('Unknown file.', 404);

  const admin = ctx.supabaseAdmin;
  try {
    const s = await editable(ctx, id);
    if (!s || s.kind !== 'testimony') return fail('This submission cannot be changed now.', 403);
    const consent = body.purpose === 'consent';

    const { data: old } = await admin.from('consent_records').select('form_path').eq('submission_id', id).maybeSingle();
    if (consent && !old) return fail('Save the consent details before adding the signed form.');

    const file = await admin.storage.from('quarantine').download(path);
    if (file.error) return fail('The upload did not arrive. Try again.', 404);

    const { type, bytes } = await strip(new Uint8Array(await file.data.arrayBuffer()), () => import('npm:pdf-lib@1.17.1'));
    if (consent && !CONSENT_TYPES.includes(type)) return fail('A consent form must be a PDF, JPEG or PNG.');
    if (!consent && type === 'application/pdf') return fail('Media must be audio or an image.');

    const bucket = consent ? 'consent-forms' : 'review-media';
    const target = `${id}/${crypto.randomUUID()}.${EXTENSION[type as keyof typeof EXTENSION]}`;
    const up = await admin.storage.from(bucket).upload(target, bytes, { contentType: type });
    if (up.error) throw new Error('could not store the cleaned file');

    const saved = consent
      ? await admin.from('consent_records').update({ form_path: target }).eq('submission_id', id)
      : await admin.from('media_assets').insert({
        submission_id: id, kind: type.startsWith('audio/') ? 'audio' : 'image', review_path: target,
        mime_type: type, bytes: bytes.length, metadata_stripped_at: new Date().toISOString(),
      });
    if (saved.error) {
      await removeFiles(ctx, bucket, [target]);
      throw new Error(`could not record the file (${saved.error.code})`);
    }
    if (consent && old?.form_path) await removeFiles(ctx, bucket, [old.form_path]);
    return Response.json({ ok: true, type, bytes: bytes.length });
  } catch (e) {
    if (e instanceof RefusedFile) return fail(e.message, 422);
    throw e;
  } finally {
    await removeFiles(ctx, 'quarantine', [path]);
  }
}

async function removeMedia(ctx: Ctx, mediaId: string) {
  if (!UUID.test(mediaId)) return fail('File not found.', 404);
  const { data: m } = await ctx.supabase.from('media_assets').select('id, submission_id, review_path, provider, provider_ref').eq('id', mediaId).maybeSingle();
  if (!m || !(await editable(ctx, m.submission_id))) return fail('File not found.', 404);
  // A public copy goes first: it matters most.
  if (m.review_path && m.provider_ref) await PROVIDERS[m.provider as keyof typeof PROVIDERS](ctx.supabaseAdmin).remove(m.provider_ref);
  if (m.review_path) await removeFiles(ctx, 'review-media', [m.review_path]);
  const { error } = await ctx.supabaseAdmin.from('media_assets').delete().eq('id', m.id);
  if (error) throw new Error('could not delete the media record');
  return Response.json({ ok: true });
}

async function deleteDraft(ctx: Ctx, id: string) {
  const s = await editable(ctx, id);
  if (!s || s.status !== 'draft' || s.author_id !== ctx.userClaims.id) return fail('Only your own draft can be deleted.', 403);
  const admin = ctx.supabaseAdmin;
  const media = await admin.from('media_assets').select('review_path').eq('submission_id', id).not('review_path', 'is', null);
  const consent = await admin.from('consent_records').select('form_path').eq('submission_id', id).not('form_path', 'is', null);
  if (media.error || consent.error) throw new Error('could not list files');
  await removeFiles(ctx, 'review-media', media.data.map((m: Ctx) => m.review_path));
  await removeFiles(ctx, 'consent-forms', consent.data.map((c: Ctx) => c.form_path));
  const { error } = await admin.from('submissions').delete().eq('id', id).eq('status', 'draft');
  if (error) throw new Error('could not delete the draft');
  return Response.json({ ok: true });
}

export default {
  fetch: withSupabase({ auth: 'user' }, async (req, ctx) => {
    if (req.method !== 'POST') return fail('Use POST', 405);
    const body = await req.json().catch(() => null);
    try {
      if (body?.action === 'process') return await process(ctx, body);
      if (body?.action === 'remove_media') return await removeMedia(ctx, String(body.media_id ?? ''));
      if (body?.action === 'delete_draft') return await deleteDraft(ctx, String(body.submission_id ?? ''));
      return fail('Unknown action.');
    } catch (e) {
      // Log what failed, never file contents or personal details.
      console.error('uploads:', e instanceof Error ? e.message : 'unknown error');
      return fail('Something went wrong on the server. Try again.', 500);
    }
  }),
};
