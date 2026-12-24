// Invites a contributor by email. Approvers only.
//
// The invite row is written as the signed-in user, so the database's own rules
// decide who may invite. Creating the account then triggers the profile (see
// app.handle_new_user). If the email cannot be sent, everything is undone.
import { withSupabase } from 'npm:@supabase/server@1.10.0';

const fail = (error: string, status = 400) => Response.json({ error }, { status });

export default {
  fetch: withSupabase({ auth: 'user' }, async (req, ctx) => {
    if (req.method !== 'POST') return fail('Use POST', 405);
    const body = await req.json().catch(() => null);
    const email = String(body?.email ?? '').trim().toLowerCase();
    const scope = Array.isArray(body?.country_scope) && body.country_scope.length ? body.country_scope.map(String) : null;
    const redirectTo = typeof body?.redirect_to === 'string' ? body.redirect_to : undefined;

    const invite = await ctx.supabase.from('invites').insert({ email, country_scope: scope }).select('id').single();
    if (invite.error) {
      if (invite.error.code === '42501') return fail('Only an approver can invite people.', 403);
      if (invite.error.code === '23505') return fail('There is already an open invite for this address.', 409);
      if (invite.error.code === '23514') return fail('Check the email address and countries.');
      console.error('invite insert failed', invite.error.code);
      return fail('The invite could not be saved.', 500);
    }

    // Supabase only redirects to addresses on the project's allow list.
    const sent = await ctx.supabaseAdmin.auth.admin.inviteUserByEmail(email, { redirectTo });
    if (!sent.error) return Response.json({ ok: true });

    console.error('invite email failed', sent.error.code ?? sent.error.status);
    const { data: row } = await ctx.supabase.from('invites').select('user_id').eq('id', invite.data.id).single();
    if (row?.user_id) await ctx.supabaseAdmin.auth.admin.deleteUser(row.user_id);
    await ctx.supabase.from('invites').update({ revoked_at: new Date().toISOString() }).eq('id', invite.data.id);

    if (sent.error.code === 'email_exists') return fail('This person already has an account.', 409);
    if (sent.error.code === 'email_address_invalid') return fail('That email address can’t receive mail. Check it and try again.');
    if (sent.error.code === 'over_email_send_rate_limit') return fail('Too many emails sent in the last hour. Try again later.', 429);
    if (sent.error.code === 'email_address_not_authorized') {
      return fail('The project can only email its own team until an email service (SMTP) is set up in Supabase.', 502);
    }
    return fail('The invite email could not be sent, so the invite was cancelled.', 502);
  }),
};
