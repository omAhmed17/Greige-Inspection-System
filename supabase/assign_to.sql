-- =====================================================================
-- Send each sample / defect to one team leader
-- (Knitting Production or Knitting Engineering).
--
-- * Supervisor picks who it goes to when submitting (required).
-- * Each team leader sees, approves and gets alerts only for what was sent
--   to them. Old submissions (sent before this change) stay visible to all.
-- * Users with can_delete (mohamed – Director) see everything.
--
-- Run users_jobs.sql first. Paste into Supabase > SQL Editor > Run.
-- Safe to run more than once.
-- =====================================================================

alter table public.submissions
  add column if not exists assigned_to uuid references public.profiles (id);

create index if not exists submissions_assigned_to_idx on public.submissions (assigned_to);

drop policy if exists "submissions read" on public.submissions;
create policy "submissions read" on public.submissions
  for select to authenticated
  using (created_by = auth.uid()
         or public.my_can_delete()
         or (public.my_role() = 'team_leader' and (assigned_to = auth.uid() or assigned_to is null)));

drop policy if exists "submissions insert" on public.submissions;
create policy "submissions insert" on public.submissions
  for insert to authenticated
  with check (created_by = auth.uid() and status = 'pending'
              and public.my_role() in ('supervisor', 'team_leader')
              and exists (select 1 from public.profiles p
                          where p.id = assigned_to and p.role = 'team_leader'));

drop policy if exists "submissions review" on public.submissions;
create policy "submissions review" on public.submissions
  for update to authenticated
  using (public.my_role() = 'team_leader'
         and (assigned_to = auth.uid() or assigned_to is null or public.my_can_delete()))
  with check (public.my_role() = 'team_leader');

notify pgrst, 'reload schema';
