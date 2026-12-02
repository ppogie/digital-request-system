-- =====================================================================
-- DIGITAL PRODUCTION REQUEST
-- Migration 006: link employees to login accounts (by email)
--
-- RUN AFTER 004_admin_role.sql
--   Supabase Dashboard -> SQL Editor -> New query -> paste -> Run
--
-- WHAT IT DOES
--   1. Adds "email" to employees (each email used by only one employee).
--   2. Keeps the login account's role in step with the employee record:
--        active Production employee  -> role Production
--        active Logistic employee    -> role Logistic
--        inactive / removed / unlinked -> role Staff
--      Admin accounts are never changed.
--      This happens when the employee is saved AND when a new login
--      account is created later with that email.
--   3. employee_accounts(): lets the Admin see which employee emails
--      already have a login account.
--
-- Safe to run more than once.
-- =====================================================================

-- 1. Email column -------------------------------------------------------
alter table public.employees add column if not exists email text;

create unique index if not exists employees_email_unique
  on public.employees (lower(email))
  where email is not null;


-- 2a. Role that an email should have -------------------------------------
create or replace function public.employee_role_for_email(p_email text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
           when e.department in ('Production', 'Logistic') then e.department
           else 'Staff'
         end
  from public.employees e
  where p_email is not null
    and lower(e.email) = lower(p_email)
    and e.is_active is distinct from false
  limit 1;
$$;

-- 2b. Apply it to the login account with that email -----------------------
create or replace function public.apply_employee_role(p_email text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_email is null or trim(p_email) = '' then
    return;
  end if;

  update public.profiles p
  set role = coalesce(public.employee_role_for_email(p_email), 'Staff')
  from auth.users u
  where u.id = p.id
    and lower(u.email) = lower(p_email)
    and p.role is distinct from 'Admin';
end;
$$;

-- 2c. When an employee is added / edited / removed ------------------------
create or replace function public.employees_after_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.email is not null then
    perform public.apply_employee_role(old.email);
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.email is not null then
    perform public.apply_employee_role(new.email);
  end if;
  return null;
end;
$$;

drop trigger if exists trg_employees_after_change on public.employees;
create trigger trg_employees_after_change
after insert or update or delete on public.employees
for each row execute function public.employees_after_change();

-- 2d. When a new login profile is created (account made after employee) ---
create or replace function public.profiles_before_insert_role()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text;
  v_role  text;
begin
  if new.role = 'Admin' then
    return new;
  end if;
  select email into v_email from auth.users where id = new.id;
  v_role := public.employee_role_for_email(v_email);
  if v_role is not null then
    new.role := v_role;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_before_insert_role on public.profiles;
create trigger trg_profiles_before_insert_role
before insert on public.profiles
for each row execute function public.profiles_before_insert_role();


-- 3. Admin view: which employee emails have a login account ---------------
create or replace function public.employee_accounts()
returns table (email text, role text)
language sql
stable
security definer
set search_path = public
as $$
  select lower(u.email)::text, p.role::text
  from public.employees e
  join auth.users u on lower(u.email) = lower(e.email)
  left join public.profiles p on p.id = u.id
  where public.is_admin();
$$;

revoke all on function public.employee_accounts() from public, anon;
grant execute on function public.employee_accounts() to authenticated;

revoke all on function public.apply_employee_role(text) from public, anon, authenticated;
revoke all on function public.employee_role_for_email(text) from public, anon, authenticated;


-- 4. Apply to employees that already have an email -------------------------
select public.apply_employee_role(email)
from public.employees
where email is not null;
