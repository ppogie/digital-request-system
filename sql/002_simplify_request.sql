-- =====================================================================
-- DIGITAL PRODUCTION REQUEST
-- Migration 002: simpler Create Request form
--
-- HOW TO RUN
--   Supabase Dashboard -> SQL Editor -> New query
--   Paste this whole file -> Run
--
-- WHAT IT DOES
--   1. Product Model and Production Quantity become optional on
--      requests (old requests keep their values).
--   2. Adds create_request(): saves the request + selected items in
--      ONE transaction and generates the Request ID automatically:
--          REQ-YYYYMMDD-001, REQ-YYYYMMDD-002, ...
--      (date in Malaysia time; counter restarts every day).
--
--   The older create_request_with_items() from migration 001 is left
--   in place so nothing breaks while the website updates.
--
-- Safe to run more than once.
-- =====================================================================

-- 1. Optional header fields --------------------------------------------
alter table public.requests alter column product_model drop not null;
alter table public.requests alter column production_quantity drop not null;


-- 2. New request function ------------------------------------------------
create or replace function public.create_request(
  p_request_date  date,
  p_staff_id      text,
  p_remarks       text,
  p_items         jsonb
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role        text;
  v_request     uuid;
  v_prefix      text;
  v_next        integer;
  v_request_id  text;
  v_item_count  integer;
  v_matched     integer;
begin
  -- Caller must be signed in with the Production role.
  if auth.uid() is null then
    raise exception 'You must be signed in.';
  end if;

  select role into v_role
  from public.profiles
  where id = auth.uid();

  if v_role is distinct from 'Production' then
    raise exception 'Only Production can create requests.';
  end if;

  -- Header fields.
  if p_request_date is null or coalesce(trim(p_staff_id), '') = '' then
    raise exception 'Please choose the staff and request date.';
  end if;

  -- Items.
  if p_items is null
     or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) = 0 then
    raise exception 'Please add at least one material item.';
  end if;

  if jsonb_array_length(p_items) > 100 then
    raise exception 'Maximum 100 items per request.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_items) as x
    where coalesce(x ->> 'material_id', '') = ''
       or coalesce(x ->> 'quantity', '') !~ '^\d+(\.\d{1,4})?$'
       or (x ->> 'quantity')::numeric <= 0
  ) then
    raise exception 'Each item needs a material and a quantity more than 0 (max 4 decimal places).';
  end if;

  select count(distinct x ->> 'material_id')
  into v_item_count
  from jsonb_array_elements(p_items) as x;

  select count(distinct m.material_id)
  into v_matched
  from jsonb_array_elements(p_items) as x
  join public.materials m on m.material_id::text = x ->> 'material_id';

  if v_matched <> v_item_count then
    raise exception 'One or more selected materials no longer exist. Refresh the page and try again.';
  end if;

  -- Generate Request ID. The lock stops two people getting the
  -- same number when they submit at the same moment.
  v_prefix := 'REQ-' || to_char(now() at time zone 'Asia/Kuala_Lumpur', 'YYYYMMDD') || '-';
  perform pg_advisory_xact_lock(hashtext('dpr_request_id'));

  select coalesce(max(substring(request_id from length(v_prefix) + 1)::integer), 0) + 1
  into v_next
  from public.requests
  where request_id like v_prefix || '%'
    and substring(request_id from length(v_prefix) + 1) ~ '^\d+$';

  v_request_id := v_prefix || lpad(v_next::text, 3, '0');

  -- Insert request header.
  insert into public.requests (
    request_id, request_date, requested_by, staff_id, remarks, status
  )
  values (
    v_request_id, p_request_date, auth.uid(), trim(p_staff_id),
    nullif(trim(p_remarks), ''), 'Pending'
  )
  returning id into v_request;

  -- The requester's selection is the source of truth.
  delete from public.request_details
  where request_uuid = v_request;

  insert into public.request_details (
    request_uuid, material_id, requested_quantity, issued_quantity
  )
  select v_request, m.material_id, sum((x ->> 'quantity')::numeric), 0
  from jsonb_array_elements(p_items) as x
  join public.materials m on m.material_id::text = x ->> 'material_id'
  group by m.material_id;

  return v_request_id;
end;
$$;

revoke all on function public.create_request(date, text, text, jsonb)
  from public, anon;

grant execute on function public.create_request(date, text, text, jsonb)
  to authenticated;
