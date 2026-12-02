-- =====================================================================
-- DIGITAL PRODUCTION REQUEST
-- Migration 010: neat receiving numbers
--
-- HOW TO RUN
--   Supabase Dashboard -> SQL Editor -> New query -> paste -> Run
--
-- WHAT IT DOES
--   Every receiving record gets a readable number instead of a long ID:
--       RCV-YYYYMMDD-001, RCV-YYYYMMDD-002, ...
--   (date in Malaysia time; the counter restarts every day)
--   - New records get the number automatically.
--   - Existing records are numbered once, in the order they were received.
--
-- Safe to run more than once.
-- =====================================================================

-- 1. Column --------------------------------------------------------------
alter table public.production_receipts add column if not exists receipt_no text;

create unique index if not exists production_receipts_receipt_no_unique
  on public.production_receipts (receipt_no)
  where receipt_no is not null;


-- 2. Number new records automatically --------------------------------------
create or replace function public.production_receipts_set_number()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prefix text;
  v_next   integer;
begin
  if new.receipt_no is not null then
    return new;
  end if;

  v_prefix := 'RCV-' || to_char(coalesce(new.received_at, now()) at time zone 'Asia/Kuala_Lumpur', 'YYYYMMDD') || '-';

  -- Stops two people getting the same number at the same moment.
  perform pg_advisory_xact_lock(hashtext('dpr_receipt_no'));

  select coalesce(max(substring(receipt_no from length(v_prefix) + 1)::integer), 0) + 1
  into v_next
  from public.production_receipts
  where receipt_no like v_prefix || '%'
    and substring(receipt_no from length(v_prefix) + 1) ~ '^\d+$';

  new.receipt_no := v_prefix || lpad(v_next::text, 3, '0');
  return new;
end;
$$;

drop trigger if exists trg_production_receipts_set_number on public.production_receipts;
create trigger trg_production_receipts_set_number
before insert on public.production_receipts
for each row execute function public.production_receipts_set_number();


-- 3. Number existing records (only those without a number) -----------------
with numbered as (
  select id,
         'RCV-' || to_char(received_at at time zone 'Asia/Kuala_Lumpur', 'YYYYMMDD') || '-' ||
         lpad(row_number() over (
                partition by to_char(received_at at time zone 'Asia/Kuala_Lumpur', 'YYYYMMDD')
                order by received_at, id
              )::text, 3, '0') as no
  from public.production_receipts
)
update public.production_receipts p
set receipt_no = n.no
from numbered n
where p.id = n.id
  and p.receipt_no is null
  and not exists (select 1 from public.production_receipts x where x.receipt_no = n.no);

-- Check
select receipt_no, received_at, received_qty
from public.production_receipts
order by received_at desc
limit 20;
