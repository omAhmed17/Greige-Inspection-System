-- =====================================================================
-- Fix: violates check constraint "submissions_sample_option_check"
-- Makes the database accept the new sample options used by the app:
--   Rejected  /  Roll 1/2  /  One Roll
-- Paste into Supabase > SQL Editor > New query > Run. Safe to run again.
-- =====================================================================

alter table public.submissions
  drop constraint if exists submissions_sample_option_check;

alter table public.submissions
  add constraint submissions_sample_option_check
  check (sample_option in ('Rejected', 'Roll 1/2', 'One Roll'))
  not valid;  -- old rows (if any) with +X / R 1/2 / R+ are kept as they are

notify pgrst, 'reload schema';
