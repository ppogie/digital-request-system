-- =====================================================================
-- DIGITAL PRODUCTION REQUEST
-- Migration 004: Admin role for Employee Management
--
-- HOW TO RUN
--   Supabase Dashboard -> SQL Editor -> New query
--   Paste this whole file -> Run
--
-- WHAT IT DOES
--   1. Allows 'Admin' as a value in profiles.role.
--   2. Employees table:
--        - every signed-in user can READ (Production needs the list
--          for the "Requested By" dropdown)
--        - only Admin can ADD / EDIT / DELETE.
--      Existing add/edit/delete policies (e.g. for Logistic) are
--      replaced.
--
-- AFTER RUNNING: make an account Admin (see the bottom of this file).
-- Safe to run more than once.
-- =====================================================================

-- 1. Allow the 'Admin' role -------------------------------------------
do $$
declare
  v_type   text;
  v_con    record;
begin
  select udt_name into v_type
  from information_schema.columns
  where table_schema = 'public' and table_name = 'profiles' and column_name = 'role';

  if v_type not in ('text', 'varchar', 'bpchar') then
    -- role is an ENUM type
    execute format('alter type public.%I add value if not exists %L', v_type, 'Admin');
  else
    -- role is text: replace any CHECK constraint that limits its values
    for v_con in
      select c.conname
      from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
      where n.nspname = 'public' and t.relname = 'profiles'
        and c.contype = 'c'
        and pg_get_constraintdef(c.oid) ilike '%role%'
    loop
      execute format('alter table public.profiles drop constraint %I', v_con.conname);
    end loop;

    alter table public.profiles
      add constraint profiles_role_check
      check (role in ('Staff', 'Production', 'Logistic', 'Admin'));
  end if;
end;
$$;


-- 2. Helper: is the current user an Admin? ------------------------------
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'Admin'
  );
$$;

grant execute on function public.is_admin() to authenticated;


-- 3. Employees access rules ----------------------------------------------
alter table public.employees enable row level security;

-- Remove every existing policy on employees, then create clear ones.
do $$
declare
  v_pol record;
begin
  for v_pol in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'employees'
  loop
    execute format('drop policy %I on public.employees', v_pol.policyname);
  end loop;
end;
$$;

create policy "Signed-in users can read employees"
  on public.employees for select
  to authenticated
  using (true);

create policy "Admin can add employees"
  on public.employees for insert
  to authenticated
  with check (public.is_admin());

create policy "Admin can edit employees"
  on public.employees for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy "Admin can delete employees"
  on public.employees for delete
  to authenticated
  using (public.is_admin());


-- =====================================================================
-- MAKE AN ACCOUNT ADMIN
--   1. Supabase -> Authentication -> Users -> Add user
--      (e.g. admin@yourcompany.com, tick "Auto Confirm User")
--   2. Run the line below with that email:
--
--   update public.profiles set role = 'Admin'
--   where id = (select id from auth.users where email = 'admin@yourcompany.com');
--
--   If no row is updated, the profile does not exist yet. Create it:
--
--   insert into public.profiles (id, role)
--   select id, 'Admin' from auth.users where email = 'admin@yourcompany.com';
-- =====================================================================
