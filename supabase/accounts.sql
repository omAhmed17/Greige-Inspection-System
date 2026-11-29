-- =====================================================================
-- Accounts: profile page + Director (can_delete) user management
--
-- * Every user can change their own username and password (Profile page).
--   They must type their current password first.
-- * The Director can see every username + password, change them, and see
--   a history of every change (who changed what, old -> new, when).
--
-- NOTE: Supabase keeps passwords one-way scrambled (hashed), so to let the
-- Director SEE them the app also keeps a readable copy in
-- public.user_credentials. Only can_delete users can read that table.
-- A password becomes visible there the next time it is set through the app
-- (or by running seed_passwords.sql for the existing users).
--
-- Run after add_mohamed.sql and users_jobs.sql.
-- Paste into Supabase > SQL Editor > Run. Safe to run more than once.
-- =====================================================================

-- 1. Readable passwords (Director only)
create table if not exists public.user_credentials (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  password   text not null,
  updated_at timestamptz not null default now()
);
alter table public.user_credentials enable row level security;
drop policy if exists "credentials director" on public.user_credentials;
create policy "credentials director" on public.user_credentials
  for select to authenticated using (public.my_can_delete());
revoke all on public.user_credentials from anon, authenticated;
grant select on public.user_credentials to authenticated;

-- 2. Change history (Director only)
create table if not exists public.account_changes (
  id         bigint generated always as identity primary key,
  user_id    uuid references public.profiles (id) on delete cascade,
  changed_by uuid references public.profiles (id) on delete set null,
  field      text not null check (field in ('username', 'password')),
  old_value  text,
  new_value  text,
  created_at timestamptz not null default now()
);
create index if not exists account_changes_created_at_idx on public.account_changes (created_at desc);
alter table public.account_changes enable row level security;
drop policy if exists "account changes director" on public.account_changes;
create policy "account changes director" on public.account_changes
  for select to authenticated using (public.my_can_delete());
revoke all on public.account_changes from anon, authenticated;
grant select on public.account_changes to authenticated;

-- 3. Internal: apply a username / password change and log it
create or replace function public._set_account(p_user uuid, p_username text, p_password text)
returns void
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_old_username text;
  v_old_password text;
  v_username text := lower(trim(coalesce(p_username, '')));
  v_password text := coalesce(p_password, '');
begin
  select username into v_old_username from public.profiles where id = p_user;
  if v_old_username is null then raise exception 'User not found.'; end if;
  select password into v_old_password from public.user_credentials where user_id = p_user;

  -- username
  if v_username <> '' and v_username <> v_old_username then
    if v_username !~ '^[a-z0-9._-]{3,30}$' then
      raise exception 'Username must be 3-30 characters: letters, numbers, dot, dash or underscore (no spaces).';
    end if;
    if exists (select 1 from public.profiles where username = v_username and id <> p_user)
       or exists (select 1 from auth.users where email = v_username || '@jad.local' and id <> p_user) then
      raise exception 'The username "%" is already taken.', v_username;
    end if;

    update auth.users set email = v_username || '@jad.local', updated_at = now() where id = p_user;
    update auth.identities
       set identity_data = identity_data || jsonb_build_object('email', v_username || '@jad.local'),
           updated_at = now()
     where user_id = p_user and provider = 'email';
    update public.profiles set username = v_username where id = p_user;

    insert into public.account_changes (user_id, changed_by, field, old_value, new_value)
    values (p_user, auth.uid(), 'username', v_old_username, v_username);
  end if;

  -- password
  if v_password <> '' then
    if length(v_password) < 8 then
      raise exception 'Password must be at least 8 characters.';
    end if;
    update auth.users
       set encrypted_password = extensions.crypt(v_password, extensions.gen_salt('bf')), updated_at = now()
     where id = p_user;
    insert into public.user_credentials (user_id, password, updated_at)
    values (p_user, v_password, now())
    on conflict (user_id) do update set password = excluded.password, updated_at = now();

    insert into public.account_changes (user_id, changed_by, field, old_value, new_value)
    values (p_user, auth.uid(), 'password', v_old_password, v_password);
  end if;
end;
$$;
revoke execute on function public._set_account(uuid, text, text) from public, anon, authenticated;

-- 4. Any user: change own username / password (needs current password)
create or replace function public.change_my_account(p_current_password text, p_new_username text, p_new_password text)
returns void
language plpgsql security definer set search_path = public, extensions
as $$
begin
  if auth.uid() is null then raise exception 'Not signed in.'; end if;
  if not exists (select 1 from auth.users
                 where id = auth.uid()
                   and encrypted_password = extensions.crypt(coalesce(p_current_password, ''), encrypted_password)) then
    raise exception 'Current password is wrong.';
  end if;
  perform public._set_account(auth.uid(), p_new_username, p_new_password);
end;
$$;
revoke execute on function public.change_my_account(text, text, text) from public, anon;
grant execute on function public.change_my_account(text, text, text) to authenticated;

-- 5. Director: change anyone's username / password
create or replace function public.admin_set_account(p_user uuid, p_new_username text, p_new_password text)
returns void
language plpgsql security definer set search_path = public, extensions
as $$
begin
  if not public.my_can_delete() then raise exception 'Only the Director can change other users.'; end if;
  perform public._set_account(p_user, p_new_username, p_new_password);
end;
$$;
revoke execute on function public.admin_set_account(uuid, text, text) from public, anon;
grant execute on function public.admin_set_account(uuid, text, text) to authenticated;

-- 6. Live updates for the Users page
do $$
begin
  alter publication supabase_realtime add table public.account_changes;
exception when duplicate_object then null;
end $$;

notify pgrst, 'reload schema';
