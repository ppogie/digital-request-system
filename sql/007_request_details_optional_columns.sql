-- =====================================================================
-- DIGITAL PRODUCTION REQUEST
-- Migration 007: fix "null value in column quantity_per_unit ... violates
--                not-null constraint" when submitting a request
--
-- HOW TO RUN
--   Supabase Dashboard -> SQL Editor -> New query -> paste -> Run
--
-- WHY
--   request_details still has required columns from the old design
--   (items generated from the Product Model, e.g. quantity_per_unit).
--   Requesters now pick items themselves, so those columns are not
--   filled. This makes them optional. Existing data is not changed.
--
--   Columns the system uses (id, request_uuid, material_id,
--   requested_quantity, issued_quantity, created_at, issued_by,
--   issued_at) and primary-key columns are left untouched.
--
-- Safe to run more than once. The last query lists what was changed.
-- =====================================================================

do $$
declare
  v_col record;
begin
  for v_col in
    select c.column_name
    from information_schema.columns c
    where c.table_schema = 'public'
      and c.table_name = 'request_details'
      and c.is_nullable = 'NO'
      and c.column_default is null
      and c.is_generated = 'NEVER'
      and c.column_name not in (
        'id', 'request_uuid', 'material_id', 'requested_quantity',
        'issued_quantity', 'created_at', 'issued_by', 'issued_at'
      )
      and c.column_name not in (
        select a.attname
        from pg_index i
        join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
        where i.indrelid = 'public.request_details'::regclass and i.indisprimary
      )
  loop
    execute format('alter table public.request_details alter column %I drop not null', v_col.column_name);
    raise notice 'Made optional: %', v_col.column_name;
  end loop;
end;
$$;

-- Show every column of request_details and whether it is required.
select column_name,
       data_type,
       case when is_nullable = 'NO' then 'required' else 'optional' end as status,
       column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'request_details'
order by ordinal_position;
