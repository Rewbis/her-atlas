// Sends queued notifications. Called after each workflow action; anything left
// over goes out with the next call. Any signed-in person may trigger it, since
// it reveals nothing and only sends what the database has queued.
import { withSupabase } from 'npm:@supabase/server@1.10.0';
import { emailSender, message } from '../_shared/email.mjs';

export default {
  fetch: withSupabase({ auth: 'user' }, async (req, ctx) => {
    if (req.method !== 'POST') return Response.json({ error: 'Use POST' }, { status: 405 });
    const env = (name: string) => Deno.env.get(name);
    const send = emailSender(env);
    if (!send) return Response.json({ configured: false });

    const { data, error } = await ctx.supabaseAdmin.rpc('claim_notifications', { p_limit: 20 });
    if (error) {
      console.error('notify: could not claim', error.code);
      return Response.json({ error: 'Notifications could not be sent.' }, { status: 500 });
    }
    for (const n of data as { id: number; email: string; event: string }[]) {
      let ok = true;
      try {
        await send({ to: n.email, ...message(n.event, env('CONTRIBUTE_URL')), idempotencyKey: `her-atlas-${n.id}` });
      } catch (e) {
        ok = false;
        console.error('notify: send failed', e instanceof Error ? e.message : 'unknown');
      }
      const done = await ctx.supabaseAdmin.rpc('finish_notification', { p_id: n.id, p_ok: ok });
      if (done.error) console.error('notify: could not record', done.error.code);
    }
    return Response.json({ configured: true });
  }),
};
