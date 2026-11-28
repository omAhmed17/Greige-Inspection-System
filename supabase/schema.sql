-- =====================================================================
-- Greige Inspection System – database setup
-- Paste this whole file into Supabase > SQL Editor > New query > Run.
-- It is safe to run more than once.
-- =====================================================================

-- ---------- 1. Profiles (one row per login, holds the role) ----------
create table if not exists public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  username   text unique not null,
  full_name  text,
  role       text not null default 'supervisor'
             check (role in ('supervisor', 'team_leader')),
  created_at timestamptz not null default now()
);

-- Helper: role of the signed-in user (used by the security rules below)
create or replace function public.my_role()
returns text
language sql stable security definer set search_path = public
as $$
  select role from public.profiles where id = auth.uid();
$$;

-- Auto-create a profile whenever a user is added in Authentication.
-- username = the part of the email before "@"  (sup1@jad.local -> sup1)
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles (id, username, role)
  values (
    new.id,
    split_part(new.email, '@', 1),
    coalesce(nullif(new.raw_user_meta_data ->> 'role', ''), 'supervisor')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Create profiles for users that already existed before this script
insert into public.profiles (id, username)
select id, split_part(email, '@', 1) from auth.users
on conflict (id) do nothing;

-- ---------- 2. Submissions (samples + defects) ----------
create table if not exists public.submissions (
  id            bigint generated always as identity primary key,
  kind          text not null check (kind in ('sample', 'defect')),
  machine_no    text not null,
  sample_option text check (sample_option in ('Rejected', 'Roll 1/2', 'One Roll')),
  defect        text,
  comment       text,
  status        text not null default 'pending'
                check (status in ('pending', 'approved', 'rejected')),
  created_by    uuid not null default auth.uid() references public.profiles (id),
  created_at    timestamptz not null default now(),
  reviewed_by   uuid references public.profiles (id),
  reviewed_at   timestamptz,
  review_note   text,
  -- a sample needs an option + comment, a defect needs the defect text
  constraint submission_fields check (
    (kind = 'sample' and sample_option is not null and length(trim(coalesce(comment, ''))) > 0)
    or
    (kind = 'defect' and length(trim(coalesce(defect, ''))) > 0)
  )
);

create index if not exists submissions_created_at_idx on public.submissions (created_at desc);
create index if not exists submissions_status_idx     on public.submissions (status);

-- Fill in who reviewed and when, automatically
create or replace function public.stamp_review()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.status is distinct from old.status then
    new.reviewed_by := auth.uid();
    new.reviewed_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists submissions_stamp_review on public.submissions;
create trigger submissions_stamp_review
  before update on public.submissions
  for each row execute function public.stamp_review();

-- ---------- 3. Security (Row Level Security) ----------
alter table public.profiles    enable row level security;
alter table public.submissions enable row level security;

-- Profiles: any signed-in user can read names/roles; nobody edits from the app
drop policy if exists "profiles readable" on public.profiles;
create policy "profiles readable" on public.profiles
  for select to authenticated using (true);

-- Submissions: supervisors see their own, team leaders see everything
drop policy if exists "submissions read" on public.submissions;
create policy "submissions read" on public.submissions
  for select to authenticated
  using (created_by = auth.uid() or public.my_role() = 'team_leader');

-- Anyone signed in can submit, only as themselves and only as "pending"
drop policy if exists "submissions insert" on public.submissions;
create policy "submissions insert" on public.submissions
  for insert to authenticated
  with check (created_by = auth.uid() and status = 'pending'
              and public.my_role() in ('supervisor', 'team_leader'));

-- Only team leaders can approve / reject
drop policy if exists "submissions review" on public.submissions;
create policy "submissions review" on public.submissions
  for update to authenticated
  using (public.my_role() = 'team_leader')
  with check (public.my_role() = 'team_leader');

-- Table permissions (this project does not grant them automatically)
grant usage on schema public to authenticated;
grant select on public.profiles to authenticated;
grant select, insert on public.submissions to authenticated;
grant usage on all sequences in schema public to authenticated;
grant execute on function public.my_role() to authenticated;
revoke all on public.profiles, public.submissions from anon;

-- Team leaders may only change the review columns, nothing else
revoke update on public.submissions from authenticated;
grant  update (status, review_note) on public.submissions to authenticated;
revoke delete on public.submissions from authenticated;

-- ---------- 4. Live updates for the team leader page ----------
do $$
begin
  alter publication supabase_realtime add table public.submissions;
exception when duplicate_object then null;
end $$;

notify pgrst, 'reload schema';
