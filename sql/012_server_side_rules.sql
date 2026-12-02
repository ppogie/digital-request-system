-- =====================================================================
-- DIGITAL PRODUCTION REQUEST
-- Migration 012: enforce the business rules in the database
--
-- HOW TO RUN (after 008)
--   Supabase Dashboard -> SQL Editor -> New query -> paste -> Run
--
-- WHY
--   The web pages already hide buttons by role, but a technical user
--   could call Supabase directly and skip the pages. These rules make
--   the database itself refuse anything the workflow does not allow:
--
--   Requests
--     - Only Logistic can approve / reject, and only a Pending request.
--     - A decision can only be Pending -> Approved / Rejected, and cannot
--       be reversed (other automatic status changes are left alone).
--     - Who decided and when is recorded (decided_by, decided_at).
--     - Short-close fields can only be set by Logistic.
--   Request items
--     - Only Logistic can change Issued Qty (plus the 003/008 rules).
--     - Requested Qty can only change while the request is Pending.
--
--   Calls made with the service-role key (Supabase dashboard, Edge
--   Functions) are not affected.
--
-- Safe to run more than once.
-- =====================================================================

-- 0. Helper: role of the signed-in user (null for service role) ---------
create or replace function public.current_app_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid();
$$;

revoke all on function public.current_app_role() from public, anon;
grant execute on function public.current_app_role() to authenticated;


-- 1. Requests -------------------------------------------------------------
alter table public.requests
  add column if not exists decided_by uuid references auth.users (id),
  add column if not exists decided_at timestamptz;

create or replace function public.requests_before_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text := public.current_app_role();
begin
  -- Service role / dashboard: no restrictions.
  if auth.uid() is null then
    return new;
  end if;

  -- The approval decision (leaving Pending).
  if new.status is distinct from old.status and old.status = 'Pending' then
    if v_role is distinct from 'Logistic' then
      raise exception 'Only Logistic can approve or reject requests.';
    end if;
    if new.status not in ('Approved', 'Rejected') then
      raise exception 'A Pending request can only be Approved or Rejected (not %).', new.status;
    end if;
    new.decided_by := auth.uid();
    new.decided_at := now();
  elsif new.status is distinct from old.status and new.status in ('Pending', 'Approved', 'Rejected') then
    -- e.g. Rejected -> Approved, Approved -> Pending: not part of the workflow
    raise exception 'Status cannot change from % to %.', old.status, new.status;
  else
    -- nobody may fake the decision fields
    new.decided_by := old.decided_by;
    new.decided_at := old.decided_at;
  end if;

  if (new.short_closed_at, new.short_closed_by, new.short_reason)
     is distinct from (old.short_closed_at, old.short_closed_by, old.short_reason)
     and v_role is distinct from 'Logistic' then
    raise exception 'Only Logistic can close a request short.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_requests_before_update on public.requests;
create trigger trg_requests_before_update
before update on public.requests
for each row execute function public.requests_before_update();


-- 2. Request items (replaces the 008 version, same rules + role checks) ---
create or replace function public.request_details_before_issue()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_received numeric;
  v_status   text;
begin
  if new.requested_quantity is distinct from old.requested_quantity
     and auth.uid() is not null then
    select status into v_status from public.requests where id = new.request_uuid;
    if v_status is distinct from 'Pending' then
      raise exception 'Requested Qty cannot be changed after the request is %.', v_status;
    end if;
  end if;

  if new.issued_quantity is not distinct from old.issued_quantity then
    return new;
  end if;

  if auth.uid() is not null and public.current_app_role() is distinct from 'Logistic' then
    raise exception 'Only Logistic can change Issued Qty.';
  end if;

  if exists (
    select 1 from public.requests
    where id = new.request_uuid and short_closed_at is not null
  ) then
    raise exception 'This request was closed short. Issued Qty can no longer be changed.';
  end if;

  if new.issued_quantity is null or new.issued_quantity < 0 then
    raise exception 'Issued Qty cannot be negative.';
  end if;

  if new.issued_quantity > new.requested_quantity then
    raise exception 'Issued Qty (%) cannot be more than Requested Qty (%).',
      new.issued_quantity, new.requested_quantity;
  end if;

  select coalesce(sum(received_qty), 0)
  into v_received
  from public.production_receipts
  where request_uuid = new.request_uuid
    and material_id = new.material_id;

  if new.issued_quantity < v_received then
    raise exception 'Issued Qty (%) cannot be less than the quantity Production has already received (%).',
      new.issued_quantity, v_received;
  end if;

  new.issued_by := auth.uid();
  new.issued_at := now();
  return new;
end;
$$;

drop trigger if exists trg_request_details_before_issue on public.request_details;
create trigger trg_request_details_before_issue
before update of issued_quantity, requested_quantity on public.request_details
for each row
execute function public.request_details_before_issue();
