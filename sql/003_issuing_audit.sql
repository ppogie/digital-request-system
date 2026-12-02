-- =====================================================================
-- DIGITAL PRODUCTION REQUEST
-- Migration 003: Material Issuing audit & safety
--
-- HOW TO RUN
--   Supabase Dashboard -> SQL Editor -> New query
--   Paste this whole file -> Run
--
-- WHAT IT DOES
--   1. Adds issued_by (who) and issued_at (when) to request_details.
--      They are filled automatically every time Issued Qty changes.
--   2. Blocks saving an Issued Qty that is
--        - below what Production has already received, or
--        - above the Requested Qty, or
--        - negative.
--      This is enforced in the database, so it holds even if someone
--      bypasses the web page.
--
-- Safe to run more than once. Existing data is not changed.
-- =====================================================================

-- 1. Audit columns ----------------------------------------------------
alter table public.request_details
  add column if not exists issued_by uuid references auth.users (id),
  add column if not exists issued_at timestamptz;


-- 2. Trigger function ---------------------------------------------------
create or replace function public.request_details_before_issue()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_received numeric;
begin
  -- Only act when the issued quantity actually changes.
  if new.issued_quantity is not distinct from old.issued_quantity then
    return new;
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
