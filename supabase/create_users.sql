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
