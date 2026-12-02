-- =====================================================================
-- DIGITAL PRODUCTION REQUEST
-- Migration 011: neat material return numbers
--
-- HOW TO RUN
--   Supabase Dashboard -> SQL Editor -> New query -> paste -> Run
--
-- WHAT IT DOES
--   Each material return gets a readable number for display:
--       RET-YYYYMMDD-001, RET-YYYYMMDD-002, ...
--   (date in Malaysia time; the counter restarts every day)
--   It is stored in a NEW column "return_ref". The old return_no
--   (e.g. RET-167F8136B92B430...) is left unchanged, so the existing
--   submit/verify functions keep working exactly as before.
--   - New returns get the number automatically.
--   - Existing returns are numbered once, in the order submitted.
--
-- Safe to run more than once.
-- =====================================================================

alter table public.material_returns add column if not exists return_ref text;

create unique index if not exists material_returns_return_ref_unique
  on public.material_returns (return_ref)
  where return_ref is not null;


create or replace function public.material_returns_set_ref()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prefix text;
  v_next   integer;
begin
  if new.return_ref is not null then
    return new;
  end if;

  v_prefix := 'RET-' || to_char(coalesce(new.submitted_at, now()) at time zone 'Asia/Kuala_Lumpur', 'YYYYMMDD') || '-';

  perform pg_advisory_xact_lock(hashtext('dpr_return_ref'));

  select coalesce(max(substring(return_ref from length(v_prefix) + 1)::integer), 0) + 1
  into v_next
  from public.material_returns
  where return_ref like v_prefix || '%'
    and substring(return_ref from length(v_prefix) + 1) ~ '^\d+$';

  new.return_ref := v_prefix || lpad(v_next::text, 3, '0');
  return new;
end;
$$;

drop trigger if exists trg_material_returns_set_ref on public.material_returns;
create trigger trg_material_returns_set_ref
before insert on public.material_returns
for each row execute function public.material_returns_set_ref();


-- Number existing returns (only those without a number)
with numbered as (
  select id,
         'RET-' || to_char(submitted_at at time zone 'Asia/Kuala_Lumpur', 'YYYYMMDD') || '-' ||
         lpad(row_number() over (
                partition by to_char(submitted_at at time zone 'Asia/Kuala_Lumpur', 'YYYYMMDD')
                order by submitted_at, id
              )::text, 3, '0') as ref
  from public.material_returns
)
update public.material_returns m
set return_ref = n.ref
from numbered n
where m.id = n.id
  and m.return_ref is null
  and not exists (select 1 from public.material_returns x where x.return_ref = n.ref);

-- Check
select return_ref, return_no, status, submitted_at
from public.material_returns
order by submitted_at desc
limit 20;
