-- =====================================================================
-- Greige Inspection System - FULL SETUP (tables + security + the two users)
-- 1) Replace the two PUT_..._PASSWORD_HERE values (section 5)
-- 2) Paste everything into Supabase > SQL Editor > Run
-- =====================================================================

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

-- ---------- 5. Users ----------
-- =====================================================================
-- Create the two app logins:
--   supervisor159  -> role: supervisor
--   leader357      -> role: team_leader
--
-- BEFORE RUNNING: replace the two  PUT_..._PASSWORD_HERE  values below
-- with your own strong passwords (12+ characters, upper + lower case,
-- numbers and a symbol). Do NOT save this file with the real passwords
-- in it – run it, then put the placeholders back.
--
-- Run schema.sql first, then paste this into Supabase > SQL Editor > Run.
-- Safe to run again: an existing user just gets the new password + role.
-- =====================================================================

do $$
declare
  u record;
  uid uuid;
begin
  for u in
    select * from (values
      ('supervisor159', 'PUT_SUPERVISOR_PASSWORD_HERE', 'supervisor',  'Supervisor 159'),
      ('leader357',     'PUT_LEADER_PASSWORD_HERE',     'team_leader', 'Team Leader 357')
    ) as t(username, password, role, full_name)
  loop
    if u.password like 'PUT_%' or length(u.password) < 12 then
      raise exception 'Set a real password (12+ characters) for % before running.', u.username;
    end if;

    select id into uid from auth.users where email = u.username || '@jad.local';

    if uid is null then
      uid := gen_random_uuid();

      insert into auth.users (
        instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
        confirmation_token, email_change, email_change_token_new, recovery_token
      ) values (
        '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated',
        u.username || '@jad.local',
        extensions.crypt(u.password, extensions.gen_salt('bf')),
        now(),
        '{"provider":"email","providers":["email"]}'::jsonb,
        jsonb_build_object('role', u.role),
        now(), now(), '', '', '', ''
      );

      insert into auth.identities (
        id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
      ) values (
        gen_random_uuid(), uid, uid::text,
        jsonb_build_object('sub', uid::text, 'email', u.username || '@jad.local', 'email_verified', true),
        'email', now(), now(), now()
      );
    else
      update auth.users
         set encrypted_password = extensions.crypt(u.password, extensions.gen_salt('bf')),
             email_confirmed_at = coalesce(email_confirmed_at, now()),
             updated_at = now()
       where id = uid;
    end if;

    -- make sure the profile exists with the right role and name
    insert into public.profiles (id, username, role, full_name)
    values (uid, u.username, u.role, u.full_name)
    on conflict (id) do update
      set username = excluded.username, role = excluded.role, full_name = excluded.full_name;
  end loop;
end $$;

-- Check the result
select p.username, p.role, p.full_name, a.email, a.email_confirmed_at is not null as confirmed
from public.profiles p join auth.users a on a.id = p.id
where p.username in ('supervisor159', 'leader357');

notify pgrst, 'reload schema';
