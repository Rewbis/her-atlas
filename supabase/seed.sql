-- Local development seed (run by `supabase db reset`). Not used in production.
--
-- Registers a placeholder approver email. Create that user in local Studio
-- (Authentication > Add user) and the account becomes an approver automatically.
-- (Sign-up is disabled, so a magic link alone cannot create the account.)
-- For a hosted project, approvers come from APPROVER_EMAILS in .env via the
-- seed script added in milestone 5. Nobody is hardcoded as an approver.
select public.bootstrap_approver('approver@example.test');
