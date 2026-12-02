-- =====================================================================
-- DIGITAL PRODUCTION REQUEST
-- Migration 009: show people's names instead of account IDs
--
-- RUN AFTER 006_link_employee_accounts.sql
--   Supabase Dashboard -> SQL Editor -> New query -> paste -> Run
--
-- WHAT IT DOES
--   Adds user_display_names(ids): turns login account IDs (e.g.
--   d3c6c1ff-...) into a readable label:
--     "Umar Hamzah (3054)"   when the account email is linked to an employee
--     "someone@gmail.com"    when it is not linked yet
--   Used by Production Receiving ("Received By") and Material Return
--   ("Submitted By").
--
-- Safe to run more than once.
-- =====================================================================

create or replace function public.user_display_names(p_ids uuid[])
returns table (user_id uuid, display_name text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  -- Only signed-in users with a working role may look names up.
  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('Production', 'Logistic', 'Admin')
  ) then
    return;
  end if;

  return query
  select u.id,
         coalesce(
           e.full_name || ' (' || e.employee_id || ')',
           u.email::text,
           'Unknown user'
         )
  from auth.users u
  left join lateral (
    select emp.full_name, emp.employee_id
    from public.employees emp
    where emp.email is not null and lower(emp.email) = lower(u.email)
    limit 1
  ) e on true
  where u.id = any (p_ids);
end;
$$;

revoke all on function public.user_display_names(uuid[]) from public, anon;
grant execute on function public.user_display_names(uuid[]) to authenticated;
