// Makes every address in APPROVER_EMAILS (.env) an approver on the hosted
// project, creating the account if needed. Sends no email: approvers then sign
// in with a magic link. Safe to run again.
import { createClient } from '@supabase/supabase-js';

const { VITE_SUPABASE_URL: url, SUPABASE_SECRET_KEY: key, APPROVER_EMAILS } = process.env;
const emails = (APPROVER_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
if (!url || !key || !emails.length) {
  console.error('Set VITE_SUPABASE_URL, SUPABASE_SECRET_KEY and APPROVER_EMAILS in .env');
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });

for (const [i, email] of emails.entries()) {
  const boot = await db.rpc('bootstrap_approver', { p_email: email });
  if (boot.error) throw new Error(boot.error.message);
  const made = await db.auth.admin.createUser({ email, email_confirm: true });
  if (made.error && made.error.code !== 'email_exists') throw new Error(made.error.message);
  console.log(`Approver ${i + 1} of ${emails.length}: ${made.error ? 'account already existed' : 'account created'}`);
}
const { data, error } = await db.from('profiles').select('role, status').eq('role', 'approver');
if (error) throw new Error(error.message);
console.log(`Approver profiles in the database: ${data.length}`);
