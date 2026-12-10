-- =====================================================================
-- DIGITAL PRODUCTION REQUEST
-- Migration 013: controls on Logistic (issue log, shortage reports,
--                locked request data, separation of duties,
--                employee change log)
--
-- HOW TO RUN (after 012)
--   Supabase Dashboard -> SQL Editor -> New query -> paste -> Run
--
-- WHAT IT DOES
--   1. Locks what was requested. After a request is submitted nobody can
--      change its date, staff, remarks, or swap the material on an item.
--      Items cannot be added or removed once the request leaves Pending.
--   2. Issue log. Every change to Issued Qty is saved in issue_log
--      (who, when, from -> to). Nobody can edit or delete these rows.
--   3. Shortage reports. If Production did not get everything Logistic
--      issued, Production reports it with a reason. The report stays
--      open until the numbers match again (Production receives the rest,
--      or Logistic corrects Issued Qty, which is itself logged).
--      Logistic can add a note but cannot close or delete a report.
--   4. Separation of duties. The account that issued a material cannot
--      also confirm receiving it. Receipts cannot be edited or deleted.
--   5. Employee change log. Every add / edit of an employee is saved
--      (who, when, before -> after). Logistic cannot add or edit the
--      employee record that uses their own login email.
--
--   Calls made with the service-role key (Supabase dashboard, Edge
--   Functions) are not affected.
--
-- Safe to run more than once.
-- =====================================================================


-- 1. Lock what was requested ----------------------------------------------
create or replace function public.requests_lock_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_keys text[] := array['request_id', 'request_date', 'requested_by', 'staff_id',
                         'remarks', 'product_model', 'production_quantity', 'created_at'];
  v_old jsonb := to_jsonb(old);
  v_new jsonb := to_jsonb(new);
  k text;
begin
  if auth.uid() is null then
    return new;
  end if;
  foreach k in array v_keys loop
    if (v_new -> k) is distinct from (v_old -> k) then
      raise exception 'Request details (%) cannot be changed after the request is submitted.', k;
    end if;
  end loop;
  return new;
end;
$$;

drop trigger if exists trg_requests_lock_fields on public.requests;
create trigger trg_requests_lock_fields
before update on public.requests
for each row execute function public.requests_lock_fields();


create or replace function public.request_details_lock_item()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
begin
  if auth.uid() is null then
    return coalesce(new, old);
  end if;

  if tg_op = 'UPDATE' then
    if (new.request_uuid, new.material_id) is distinct from (old.request_uuid, old.material_id) then
      raise exception 'The material on a request item cannot be changed.';
    end if;
    return new;
  end if;

  select status into v_status
  from public.requests
  where id = coalesce(new.request_uuid, old.request_uuid);

  if v_status is distinct from 'Pending' then
    raise exception 'Items cannot be added or removed after the request is %.', v_status;
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_request_details_lock_item on public.request_details;
create trigger trg_request_details_lock_item
before insert or update or delete on public.request_details
for each row execute function public.request_details_lock_item();


-- 2. Issue log ------------------------------------------------------------
-- material_id gets the same type as request_details.material_id.
do $$
declare
  v_type text;
begin
  select format_type(a.atttypid, a.atttypmod) into v_type
  from pg_attribute a
  where a.attrelid = 'public.request_details'::regclass
    and a.attname = 'material_id';

  execute format($f$
    create table if not exists public.issue_log (
      id           bigint generated always as identity primary key,
      request_uuid uuid not null references public.requests (id),
      material_id  %1$s not null,
      old_qty      numeric,
      new_qty      numeric,
      changed_by   uuid references auth.users (id),
      changed_at   timestamptz not null default now()
    )$f$, v_type);

  execute format($f$
    create table if not exists public.material_shortages (
      id            bigint generated always as identity primary key,
      request_uuid  uuid not null references public.requests (id),
      material_id   %1$s not null,
      issued_qty    numeric not null,
      received_qty  numeric not null,
      missing_qty   numeric not null,
      reason        text not null,
      reported_by   uuid references auth.users (id),
      reported_at   timestamptz not null default now(),
      logistic_note text,
      noted_by      uuid references auth.users (id),
      noted_at      timestamptz,
      resolved_at   timestamptz,
      resolution    text
    )$f$, v_type);
end;
$$;

create index if not exists issue_log_request_idx on public.issue_log (request_uuid, changed_at);
create index if not exists material_shortages_request_idx on public.material_shortages (request_uuid);

create or replace function public.request_details_log_issue()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.issued_quantity is distinct from old.issued_quantity then
    insert into public.issue_log (request_uuid, material_id, old_qty, new_qty, changed_by)
    values (new.request_uuid, new.material_id, old.issued_quantity, new.issued_quantity, auth.uid());
    perform public.resolve_shortages(new.request_uuid, new.material_id);
  end if;
  return null;
end;
$$;


-- 3. Shortage reports -----------------------------------------------------
-- Close open reports once Issued Qty <= Received Qty for that material.
create or replace function public.resolve_shortages(p_request_uuid uuid, p_material_id anyelement)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_issued   numeric;
  v_received numeric;
begin
  select coalesce(sum(issued_quantity), 0) into v_issued
  from public.request_details
  where request_uuid = p_request_uuid and material_id = p_material_id;

  select coalesce(sum(received_qty), 0) into v_received
  from public.production_receipts
  where request_uuid = p_request_uuid and material_id = p_material_id;

  if v_issued <= v_received then
    update public.material_shortages
    set resolved_at = now(),
        resolution  = format('Issued %s, received %s — quantities now match.', v_issued, v_received)
    where request_uuid = p_request_uuid
      and material_id = p_material_id
      and resolved_at is null;
  end if;
end;
$$;

revoke all on function public.resolve_shortages(uuid, anyelement) from public, anon, authenticated;

drop trigger if exists trg_request_details_log_issue on public.request_details;
create trigger trg_request_details_log_issue
after update of issued_quantity on public.request_details
for each row execute function public.request_details_log_issue();


-- Production reports that part of the issued quantity never arrived.
create or replace function public.report_shortage(
  p_request_uuid uuid,
  p_material_id  text,
  p_reason       text
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner    uuid;
  v_issued   numeric;
  v_received numeric;
  v_id       bigint;
begin
  if auth.uid() is null then
    raise exception 'You must be signed in.';
  end if;
  if public.current_app_role() is distinct from 'Production' then
    raise exception 'Only Production can report a shortage.';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Please give a reason.';
  end if;

  select requested_by into v_owner from public.requests where id = p_request_uuid;
  if not found then
    raise exception 'Request not found.';
  end if;
  if v_owner is distinct from auth.uid() then
    raise exception 'You can only report shortages on your own requests.';
  end if;

  select coalesce(sum(issued_quantity), 0) into v_issued
  from public.request_details
  where request_uuid = p_request_uuid and material_id::text = p_material_id;

  select coalesce(sum(received_qty), 0) into v_received
  from public.production_receipts
  where request_uuid = p_request_uuid and material_id::text = p_material_id;

  if v_issued <= v_received then
    raise exception 'Nothing is missing: issued %, received %.', v_issued, v_received;
  end if;

  if exists (
    select 1 from public.material_shortages
    where request_uuid = p_request_uuid and material_id::text = p_material_id
      and resolved_at is null
  ) then
    raise exception 'A shortage report for this material is already open.';
  end if;

  insert into public.material_shortages
    (request_uuid, material_id, issued_qty, received_qty, missing_qty, reason, reported_by)
  select p_request_uuid, d.material_id, v_issued, v_received, v_issued - v_received,
         left(trim(p_reason), 300), auth.uid()
  from public.request_details d
  where d.request_uuid = p_request_uuid and d.material_id::text = p_material_id
  limit 1
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.report_shortage(uuid, text, text) from public, anon;
grant execute on function public.report_shortage(uuid, text, text) to authenticated;


-- Logistic answers a report (cannot close or delete it).
create or replace function public.note_shortage(p_id bigint, p_note text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.current_app_role() is distinct from 'Logistic' then
    raise exception 'Only Logistic can reply to a shortage report.';
  end if;
  if coalesce(trim(p_note), '') = '' then
    raise exception 'Please write a note.';
  end if;
  update public.material_shortages
  set logistic_note = left(trim(p_note), 300),
      noted_by = auth.uid(),
      noted_at = now()
  where id = p_id;
  if not found then
    raise exception 'Shortage report not found.';
  end if;
end;
$$;

revoke all on function public.note_shortage(bigint, text) from public, anon;
grant execute on function public.note_shortage(bigint, text) to authenticated;


-- 4. Separation of duties on receipts ------------------------------------
create or replace function public.production_receipts_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return coalesce(new, old);
  end if;

  if tg_op <> 'INSERT' then
    raise exception 'Receipts cannot be edited or deleted.';
  end if;

  if public.current_app_role() is distinct from 'Production' then
    raise exception 'Only Production can confirm receiving.';
  end if;

  if exists (
    select 1 from public.issue_log
    where request_uuid = new.request_uuid
      and material_id = new.material_id
      and changed_by = auth.uid()
  ) or exists (
    select 1 from public.request_details
    where request_uuid = new.request_uuid
      and material_id = new.material_id
      and issued_by = auth.uid()
  ) then
    raise exception 'You issued this material, so you cannot also confirm receiving it.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_production_receipts_guard on public.production_receipts;
create trigger trg_production_receipts_guard
before insert or update or delete on public.production_receipts
for each row execute function public.production_receipts_guard();

create or replace function public.production_receipts_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.resolve_shortages(new.request_uuid, new.material_id);
  return null;
end;
$$;

drop trigger if exists trg_production_receipts_after_insert on public.production_receipts;
create trigger trg_production_receipts_after_insert
after insert on public.production_receipts
for each row execute function public.production_receipts_after_insert();


-- 5. Employee change log --------------------------------------------------
create table if not exists public.employee_changes (
  id          bigint generated always as identity primary key,
  action      text not null,
  employee_id text,
  full_name   text,
  before_data jsonb,
  after_data  jsonb,
  changed_by  uuid references auth.users (id),
  changed_at  timestamptz not null default now()
);

create index if not exists employee_changes_time_idx on public.employee_changes (changed_at desc);

create or replace function public.employees_guard_self()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me text;
begin
  if auth.uid() is null then
    return coalesce(new, old);
  end if;
  select lower(email) into v_me from auth.users where id = auth.uid();
  if v_me is not null and (
       (tg_op in ('UPDATE', 'DELETE') and lower(old.email) = v_me) or
       (tg_op in ('INSERT', 'UPDATE') and lower(new.email) = v_me)
     ) then
    raise exception 'You cannot add or change the employee record for your own login. Ask another Logistic staff member.';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_employees_guard_self on public.employees;
create trigger trg_employees_guard_self
before insert or update or delete on public.employees
for each row execute function public.employees_guard_self();

create or replace function public.employees_log_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.employee_changes (action, employee_id, full_name, before_data, after_data, changed_by)
  values (
    lower(tg_op),
    coalesce(new.employee_id, old.employee_id)::text,
    coalesce(new.full_name, old.full_name)::text,
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end,
    auth.uid()
  );
  return null;
end;
$$;

drop trigger if exists trg_employees_log_change on public.employees;
create trigger trg_employees_log_change
after insert or update or delete on public.employees
for each row execute function public.employees_log_change();


-- 6. Who can read the new tables (nobody can write them directly) --------
alter table public.issue_log          enable row level security;
alter table public.material_shortages enable row level security;
alter table public.employee_changes   enable row level security;

revoke all on public.issue_log, public.material_shortages, public.employee_changes from anon;
revoke insert, update, delete, truncate on public.issue_log, public.material_shortages, public.employee_changes from authenticated;
grant select on public.issue_log, public.material_shortages, public.employee_changes to authenticated;

drop policy if exists "Read issue log" on public.issue_log;
create policy "Read issue log" on public.issue_log
for select to authenticated
using (
  public.current_app_role() = 'Logistic'
  or exists (select 1 from public.requests r
             where r.id = issue_log.request_uuid and r.requested_by = auth.uid())
);

drop policy if exists "Read shortage reports" on public.material_shortages;
create policy "Read shortage reports" on public.material_shortages
for select to authenticated
using (
  public.current_app_role() = 'Logistic'
  or exists (select 1 from public.requests r
             where r.id = material_shortages.request_uuid and r.requested_by = auth.uid())
);

-- Both departments can see employee changes, so Production can spot a
-- Logistic user adding a "Production" employee that does not exist.
drop policy if exists "Read employee changes" on public.employee_changes;
create policy "Read employee changes" on public.employee_changes
for select to authenticated
using (public.current_app_role() in ('Production', 'Logistic'));
