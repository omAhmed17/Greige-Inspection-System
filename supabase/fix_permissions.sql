-- =====================================================================
-- Fix: "No profile found" / "permission denied for table ..."
-- This Supabase project does not give the app access to new tables
-- automatically, so we grant it here. Row Level Security still decides
-- WHICH rows each user can see (supervisor = own rows only).
-- Paste into Supabase > SQL Editor > Run. Safe to run more than once.
-- =====================================================================

grant usage on schema public to authenticated;

-- profiles: read only
grant select on public.profiles to authenticated;

-- submissions: read + create; update only the review columns; no delete
grant select, insert on public.submissions to authenticated;
grant update (status, review_note) on public.submissions to authenticated;

-- the identity column needs its sequence for inserts
grant usage on all sequences in schema public to authenticated;

-- helper used by the security rules
grant execute on function public.my_role() to authenticated;

-- logged-out visitors get nothing
revoke all on public.profiles, public.submissions from anon;

-- make the API see the changes right away
notify pgrst, 'reload schema';
