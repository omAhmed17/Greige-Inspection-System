-- =====================================================================
-- Department replies: Knitting Production and Knitting Engineering each
-- reply (Accept / Reject) to every sample or defect sent to them.
--
-- * profiles.department     = 'production' | 'engineering' (team leaders)
-- * submissions.departments = which departments it was sent to
-- * submission_replies      = one reply per department per submission.
--   Any user of that department can reply for the department.
-- * submissions.status is worked out automatically:
--     pending  until every department it was sent to has replied,
--     rejected if any department rejected, otherwise approved.
-- * Old submissions keep their status. The old approve/reject is copied
--   as a reply of the reviewer's department.
--
-- Run after multi_recipients.sql and accounts.sql.
-- Paste into Supabase > SQL Editor > Run. Safe to run more than once.
-- =====================================================================

-- 1. Department of each user
alter table public.profiles add column if not exists department text;
alter table public.profiles drop constraint if exists profiles_department_check;
alter table public.profiles add constraint profiles_department_check
  check (department is null or department in ('production', 'engineering'));

update public.profiles
   set department = case job_description
                      when 'Knitting Production'  then 'production'
                      when 'Knitting Engineering' then 'engineering'
                    end
 where department is null and role = 'team_leader'
   and job_description in ('Knitting Production', 'Knitting Engineering');

create or replace function public.my_department()
returns text
language sql stable security definer set search_path = public
as $$
  select department from public.profiles where id = auth.uid();
$$;
grant execute on function public.my_department() to authenticated;

-- 2. Which departments a submission was sent to
alter table public.submissions add column if not exists departments text[];
create index if not exists submissions_departments_idx on public.submissions using gin (departments);

update public.submissions s
   set departments = coalesce(
         (select array_agg(distinct p.department order by p.department)
            from public.profiles p
           where p.department is not null
             and (p.id = any(coalesce(s.recipients, '{}')) or p.id = s.assigned_to)),
         array['production', 'engineering'])
 where s.departments is null;

-- New submissions from an older page (no departments sent): work them out
create or replace function public.fill_departments()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.departments is null or cardinality(new.departments) = 0 then
    select array_agg(distinct p.department order by p.department) into new.departments
      from public.profiles p
     where p.department is not null
       and (p.id = any(coalesce(new.recipients, '{}')) or p.id = new.assigned_to);
  end if;
  return new;
end;
$$;
drop trigger if exists submissions_fill_departments on public.submissions;
create trigger submissions_fill_departments
  before insert on public.submissions
  for each row execute function public.fill_departments();

-- Every user of a department sees what was sent to that department
drop policy if exists "submissions read" on public.submissions;
create policy "submissions read" on public.submissions
  for select to authenticated
  using (created_by = auth.uid()
         or public.my_can_delete()
         or (public.my_role() = 'team_leader' and (
                auth.uid() = any(coalesce(recipients, '{}'))
             or assigned_to = auth.uid()
             or public.my_department() = any(coalesce(departments, '{}'))
             or (assigned_to is null and coalesce(cardinality(recipients), 0) = 0))));

-- 3. Replies
create table if not exists public.submission_replies (
  id            bigint generated always as identity primary key,
  submission_id bigint not null references public.submissions (id) on delete cascade,
  department    text not null check (department in ('production', 'engineering')),
  decision      text not null check (decision in ('accepted', 'rejected')),
  note          text,
  replied_by    uuid not null default auth.uid() references public.profiles (id),
  replied_at    timestamptz not null default now(),
  unique (submission_id, department)
);
create index if not exists submission_replies_submission_idx on public.submission_replies (submission_id);
create index if not exists submission_replies_replied_at_idx on public.submission_replies (replied_at desc);

-- Copy old approvals / rejections as replies (before the status trigger exists,
-- so old statuses are not changed)
drop trigger if exists submission_replies_status on public.submission_replies;
insert into public.submission_replies (submission_id, department, decision, note, replied_by, replied_at)
select s.id, p.department,
       case s.status when 'approved' then 'accepted' else 'rejected' end,
       s.review_note, s.reviewed_by, coalesce(s.reviewed_at, s.created_at)
  from public.submissions s
  join public.profiles p on p.id = s.reviewed_by
 where s.status in ('approved', 'rejected') and p.department is not null
on conflict (submission_id, department) do nothing;

-- Who replied / when: always the signed-in user and now
create or replace function public.stamp_reply()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is not null then          -- not when run from the SQL Editor
    new.replied_by := auth.uid();
    new.replied_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists submission_replies_stamp on public.submission_replies;
create trigger submission_replies_stamp
  before insert or update on public.submission_replies
  for each row execute function public.stamp_reply();

-- Work out the submission status from its replies
create or replace function public.refresh_submission_status()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  sid bigint := coalesce(new.submission_id, old.submission_id);
  needed text[];
  n_needed int;
  n_replied int;
  n_rejected int;
  last_by uuid;
  last_at timestamptz;
  new_status text;
begin
  select coalesce(departments, '{}') into needed from public.submissions where id = sid;
  if needed is null then return null; end if;   -- submission was deleted
  n_needed := cardinality(needed);

  select count(*) filter (where department = any(needed)),
         count(*) filter (where department = any(needed) and decision = 'rejected')
    into n_replied, n_rejected
    from public.submission_replies where submission_id = sid;

  select replied_by, replied_at into last_by, last_at
    from public.submission_replies where submission_id = sid
   order by replied_at desc limit 1;

  new_status := case
    when n_needed = 0 or n_replied < n_needed then 'pending'
    when n_rejected > 0 then 'rejected'
    else 'approved' end;

  update public.submissions
     set status = new_status,
         reviewed_by = case when new_status = 'pending' then null else last_by end,
         reviewed_at = case when new_status = 'pending' then null else last_at end
   where id = sid;
  return null;
end;
$$;

-- stamp_review must not overwrite the values set above
create or replace function public.stamp_review()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.status is distinct from old.status
     and new.reviewed_by is not distinct from old.reviewed_by
     and new.reviewed_at is not distinct from old.reviewed_at then
    new.reviewed_by := auth.uid();
    new.reviewed_at := now();
  end if;
  return new;
end;
$$;

create trigger submission_replies_status
  after insert or update or delete on public.submission_replies
  for each row execute function public.refresh_submission_status();

-- 4. Security for replies
alter table public.submission_replies enable row level security;

-- read: whoever can see the submission
drop policy if exists "replies read" on public.submission_replies;
create policy "replies read" on public.submission_replies
  for select to authenticated
  using (exists (select 1 from public.submissions s where s.id = submission_id));

-- reply / change reply: only for your own department, only if it was sent to it
drop policy if exists "replies insert" on public.submission_replies;
create policy "replies insert" on public.submission_replies
  for insert to authenticated
  with check (public.my_role() = 'team_leader'
              and department = public.my_department()
              and exists (select 1 from public.submissions s
                          where s.id = submission_id and department = any(coalesce(s.departments, '{}'))));

drop policy if exists "replies update" on public.submission_replies;
create policy "replies update" on public.submission_replies
  for update to authenticated
  using (department = public.my_department())
  with check (department = public.my_department());

drop policy if exists "replies delete" on public.submission_replies;
create policy "replies delete" on public.submission_replies
  for delete to authenticated
  using (department = public.my_department() or public.my_can_delete());

revoke all on public.submission_replies from anon, authenticated;
grant select, insert, delete on public.submission_replies to authenticated;
grant update (decision, note) on public.submission_replies to authenticated;

-- 5. Live updates
do $$
begin
  alter publication supabase_realtime add table public.submission_replies;
exception when duplicate_object then null;
end $$;

notify pgrst, 'reload schema';

-- Check
select username, job_description, department from public.profiles where role = 'team_leader' order by department, username;
