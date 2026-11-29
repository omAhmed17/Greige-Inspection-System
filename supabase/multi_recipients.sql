-- =====================================================================
-- Send a sample / defect to ONE OR BOTH team leaders
-- (Knitting Production and/or Knitting Engineering).
--
-- * New column submissions.recipients = list of team leaders it was sent to
--   (assigned_to is kept and set to the first one, for older pages).
-- * Every leader in the list sees it, gets the alert and can approve it.
--   When one of them approves / rejects, it is done for everyone.
-- * Old submissions keep working (copied from assigned_to).
-- * Director (can_delete) still sees everything.
--
-- Run after assign_to.sql. Paste into Supabase > SQL Editor > Run.
-- Safe to run more than once.
-- =====================================================================

alter table public.submissions add column if not exists recipients uuid[];

update public.submissions
   set recipients = array[assigned_to]
 where assigned_to is not null and recipients is null;

create index if not exists submissions_recipients_idx on public.submissions using gin (recipients);

drop policy if exists "submissions read" on public.submissions;
create policy "submissions read" on public.submissions
  for select to authenticated
  using (created_by = auth.uid()
         or public.my_can_delete()
         or (public.my_role() = 'team_leader' and (
                auth.uid() = any(coalesce(recipients, '{}'))
             or assigned_to = auth.uid()
             or (assigned_to is null and coalesce(cardinality(recipients), 0) = 0))));

drop policy if exists "submissions insert" on public.submissions;
create policy "submissions insert" on public.submissions
  for insert to authenticated
  with check (created_by = auth.uid() and status = 'pending'
              and public.my_role() in ('supervisor', 'team_leader')
              and coalesce(cardinality(recipients), 0) >= 1
              and not exists (select 1 from unnest(recipients) as x(id)
                              where not exists (select 1 from public.profiles p
                                                where p.id = x.id and p.role = 'team_leader')));

drop policy if exists "submissions review" on public.submissions;
create policy "submissions review" on public.submissions
  for update to authenticated
  using (public.my_role() = 'team_leader' and (
            auth.uid() = any(coalesce(recipients, '{}'))
         or assigned_to = auth.uid()
         or (assigned_to is null and coalesce(cardinality(recipients), 0) = 0)
         or public.my_can_delete()))
  with check (public.my_role() = 'team_leader');

notify pgrst, 'reload schema';
