-- =====================================================================
-- Add 9 Knitting Production logins: production1 ... production9
--
-- * Role team_leader, job "Knitting Production", department production.
-- * Each NEW user gets a random password. It is shown at the end of this
--   script and on the Director's Users page (where it can be changed).
--   Existing users are not changed, so it is safe to run again.
-- * No passwords are saved in this file.
--
-- Run after department_replies.sql and accounts.sql.
-- Paste into Supabase > SQL Editor > Run.
-- =====================================================================

do $$
declare
  i int;
  uname text;
  pw text;
  uid uuid;
begin
  for i in 1..9 loop
    uname := 'production' || i;
    select id into uid from auth.users where email = uname || '@jad.local';
    continue when uid is not null;

    uid := gen_random_uuid();
    pw  := 'Prod' || i || '-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);

    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, email_change, email_change_token_new, recovery_token
    ) values (
      '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated',
      uname || '@jad.local',
      extensions.crypt(pw, extensions.gen_salt('bf')),
      now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('role', 'team_leader'),
      now(), now(), '', '', '', ''
    );

    insert into auth.identities (
      id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
    ) values (
      gen_random_uuid(), uid, uid::text,
      jsonb_build_object('sub', uid::text, 'email', uname || '@jad.local', 'email_verified', true),
      'email', now(), now(), now()
    );

    insert into public.profiles (id, username, role, full_name, job_description, department)
    values (uid, uname, 'team_leader', 'Production ' || i, 'Knitting Production', 'production')
    on conflict (id) do update
      set username = excluded.username, role = excluded.role, full_name = excluded.full_name,
          job_description = excluded.job_description, department = excluded.department;

    -- readable copy for the Director's Users page
    insert into public.user_credentials (user_id, password, updated_at)
    values (uid, pw, now())
    on conflict (user_id) do update set password = excluded.password, updated_at = now();
  end loop;
end $$;

-- The new logins and their passwords
select p.username, c.password, p.full_name, p.department
  from public.profiles p
  left join public.user_credentials c on c.user_id = p.id
 where p.department = 'production'
 order by p.username;
