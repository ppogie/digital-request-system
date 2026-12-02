-- =====================================================================
-- DIGITAL PRODUCTION REQUEST
-- Migration 001: requester selects material items
--
-- HOW TO RUN
--   Supabase Dashboard -> SQL Editor -> New query
--   Paste this whole file -> Run
--
-- WHAT IT DOES
--   Adds the function create_request_with_items(). The Create Request
--   form calls it to save the request AND the items the requester
--   selected, in ONE transaction. If anything fails (duplicate
--   Request ID, bad item, bad quantity), nothing is saved.
--
--   The items chosen by the requester become the request_details
--   rows that Logistic sees on the Material Issuing page. If an
--   existing trigger also auto-creates request_details from the
--   Product Model, those rows are replaced by the selected items.
--
-- Safe to run more than once.
-- =====================================================================

create or replace function public.create_request_with_items(
  p_request_id           text,
  p_request_date         date,
  p_staff_id             text,
  p_product_model        text,
  p_production_quantity  integer,
  p_remarks              text,
  p_items                jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role        text;
  v_request     uuid;
  v_item_count  integer;
  v_matched     integer;
begin
  -- 1. Caller must be signed in with the Production role.
  if auth.uid() is null then
    raise exception 'You must be signed in.';
  end if;

  select role into v_role
  from public.profiles
  where id = auth.uid();

  if v_role is distinct from 'Production' then
    raise exception 'Only Production can create requests.';
  end if;

  -- 2. Validate header fields.
  if coalesce(trim(p_request_id), '') = ''
     or p_request_date is null
     or coalesce(trim(p_staff_id), '') = ''
     or coalesce(trim(p_product_model), '') = ''
     or p_production_quantity is null
     or p_production_quantity < 1 then
    raise exception 'Please complete all required fields.';
  end if;

  -- 3. Validate items.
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

  -- 4. Insert the request header.
  insert into public.requests (
    request_id, request_date, requested_by, staff_id,
    product_model, production_quantity, remarks, status
  )
  values (
    trim(p_request_id), p_request_date, auth.uid(), trim(p_staff_id),
    trim(p_product_model), p_production_quantity,
    nullif(trim(p_remarks), ''), 'Pending'
  )
  returning id into v_request;

  -- 5. The requester's selection is the source of truth:
  --    remove any rows an auto-fill trigger may have created.
  delete from public.request_details
  where request_uuid = v_request;

  -- 6. Insert selected items (same material twice = quantities added).
  insert into public.request_details (
    request_uuid, material_id, requested_quantity, issued_quantity
  )
  select v_request, m.material_id, sum((x ->> 'quantity')::numeric), 0
  from jsonb_array_elements(p_items) as x
  join public.materials m on m.material_id::text = x ->> 'material_id'
  group by m.material_id;

  return v_request;
end;
$$;

-- Only signed-in users may call it (the function itself checks the role).
revoke all on function public.create_request_with_items(
  text, date, text, text, integer, text, jsonb
) from public, anon;

grant execute on function public.create_request_with_items(
  text, date, text, text, integer, text, jsonb
) to authenticated;

-- Production must be able to read the material list for the picker.
-- If RLS is on for materials but there is no SELECT policy yet,
-- add one that lets signed-in users read (not change) materials.
do $$
begin
  if exists (
       select 1 from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public'
         and c.relname = 'materials'
         and c.relrowsecurity
     )
     and not exists (
       select 1 from pg_policies
       where schemaname = 'public'
         and tablename = 'materials'
         and cmd in ('SELECT', 'ALL')
     ) then
    execute 'create policy "Signed-in users can read materials"
             on public.materials for select
             to authenticated using (true)';
  end if;
end;
$$;
