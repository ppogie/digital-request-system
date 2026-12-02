-- =====================================================================
-- DIGITAL PRODUCTION REQUEST
-- Migration 008: Close – Short Issue
--
-- HOW TO RUN
--   Supabase Dashboard -> SQL Editor -> New query -> paste -> Run
--
-- WHAT IT DOES
--   When the store cannot supply the full quantity, Logistic can close
--   the request as "short". The request keeps status Approved (so
--   Production can still receive what was issued), and these are recorded:
--     short_closed_at   when it was closed
--     short_closed_by   who closed it (Logistic account)
--     short_reason      why (e.g. Out of stock, Supplier delay)
--   After closing, Issued Qty can no longer be changed.
--
--   It also (re)applies the Material Issuing safety rules from 003
--   (issued_by / issued_at, no issuing below received / above requested),
--   so it works whether or not 003 was run.
--
-- Safe to run more than once.
-- =====================================================================

-- 1. Columns ------------------------------------------------------------
alter table public.requests
  add column if not exists short_closed_at timestamptz,
  add column if not exists short_closed_by uuid references auth.users (id),
  add column if not exists short_reason    text;

alter table public.request_details
  add column if not exists issued_by uuid references auth.users (id),
  add column if not exists issued_at timestamptz;


-- 2. Close a request as short (Logistic only) ------------------------------
create or replace function public.close_request_short(
  p_request_uuid uuid,
  p_reason       text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role    text;
  v_status  text;
  v_closed  timestamptz;
  v_short   integer;
begin
  if auth.uid() is null then
    raise exception 'You must be signed in.';
  end if;

  select role into v_role from public.profiles where id = auth.uid();
  if v_role is distinct from 'Logistic' then
    raise exception 'Only Logistic can close a request.';
  end if;

  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Please give a reason for closing short.';
  end if;

  select status, short_closed_at into v_status, v_closed
  from public.requests
  where id = p_request_uuid
  for update;

  if not found then
    raise exception 'Request not found.';
  end if;
  if v_status is distinct from 'Approved' then
    raise exception 'Only Approved requests can be closed short.';
  end if;
  if v_closed is not null then
    raise exception 'This request is already closed.';
  end if;

  select count(*) into v_short
  from public.request_details
  where request_uuid = p_request_uuid
    and coalesce(issued_quantity, 0) < requested_quantity;

  if v_short = 0 then
    raise exception 'Every item is fully issued. There is nothing short to close.';
  end if;

  update public.requests
  set short_closed_at = now(),
      short_closed_by = auth.uid(),
      short_reason    = left(trim(p_reason), 300)
  where id = p_request_uuid;
end;
$$;

revoke all on function public.close_request_short(uuid, text) from public, anon;
grant execute on function public.close_request_short(uuid, text) to authenticated;


-- 3. Issuing rules (same as 003, plus: locked after closing short) ---------
create or replace function public.request_details_before_issue()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_received numeric;
begin
  if new.issued_quantity is not distinct from old.issued_quantity then
    return new;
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
before update of issued_quantity on public.request_details
for each row
execute function public.request_details_before_issue();
