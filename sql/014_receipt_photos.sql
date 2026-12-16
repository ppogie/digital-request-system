-- =====================================================================
-- DIGITAL PRODUCTION REQUEST
-- Migration 014: photo proof when Production receives materials
--
-- HOW TO RUN (after 013)
--   Supabase Dashboard -> SQL Editor -> New query -> paste -> Run
--
-- WHAT IT DOES
--   1. Creates a private Storage bucket "receipt-photos" (images only,
--      up to 5 MB each). Only logged-in users can see the photos.
--   2. Production can upload photos only into their own folder
--      (<their user id>/...). Nobody can replace or delete a photo
--      from the app, so a photo stays as proof.
--   3. Table receipt_photos links each photo to a receipt (RCV No.).
--      Photos are added through add_receipt_photo(), which checks that
--      the caller is the person who confirmed that receipt, that the
--      file is really in their folder, and allows at most 3 photos per
--      receipt. Rows cannot be edited or deleted from the app.
--
--   Calls made with the service-role key (Supabase dashboard, Edge
--   Functions) are not affected.
--
-- Safe to run more than once.
-- =====================================================================


-- 1. Storage bucket -------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipt-photos', 'receipt-photos', false, 5242880,
        array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "receipt photos: read" on storage.objects;
create policy "receipt photos: read"
on storage.objects for select
to authenticated
using (bucket_id = 'receipt-photos');

drop policy if exists "receipt photos: production uploads own folder" on storage.objects;
create policy "receipt photos: production uploads own folder"
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'receipt-photos'
  and (storage.foldername(name))[1] = auth.uid()::text
  and public.current_app_role() = 'Production'
);
-- No update / delete policies: photos cannot be replaced or removed.


-- 2. receipt_photos table -------------------------------------------------
-- receipt_id gets the same type as production_receipts.id.
do $$
declare
  v_type text;
begin
  select format_type(a.atttypid, a.atttypmod) into v_type
  from pg_attribute a
  where a.attrelid = 'public.production_receipts'::regclass
    and a.attname = 'id';

  execute format($f$
    create table if not exists public.receipt_photos (
      id          bigint generated always as identity primary key,
      receipt_id  %1$s not null references public.production_receipts (id),
      photo_path  text not null unique,
      uploaded_by uuid references auth.users (id),
      uploaded_at timestamptz not null default now()
    )$f$, v_type);
end;
$$;

create index if not exists receipt_photos_receipt_idx on public.receipt_photos (receipt_id);

alter table public.receipt_photos enable row level security;
revoke insert, update, delete on public.receipt_photos from anon, authenticated;
grant select on public.receipt_photos to authenticated;

drop policy if exists "receipt photos rows: read" on public.receipt_photos;
create policy "receipt photos rows: read"
on public.receipt_photos for select
to authenticated
using (true);


-- 3. add_receipt_photo() --------------------------------------------------
-- Created with the same id type as production_receipts.id.
do $$
declare
  v_type text;
begin
  select format_type(a.atttypid, a.atttypmod) into v_type
  from pg_attribute a
  where a.attrelid = 'public.production_receipts'::regclass
    and a.attname = 'id';

  execute format($f$
    create or replace function public.add_receipt_photo(p_receipt_id %1$s, p_path text)
    returns bigint
    language plpgsql
    security definer
    set search_path = public
    as $body$
    declare
      v_id bigint;
    begin
      if auth.uid() is null then
        raise exception 'Please log in.';
      end if;

      if not exists (
        select 1 from public.production_receipts
        where id = p_receipt_id and received_by = auth.uid()
      ) then
        raise exception 'You can only add photos to receipts you confirmed.';
      end if;

      if p_path is null or split_part(p_path, '/', 1) <> auth.uid()::text then
        raise exception 'Photo must be in your own folder.';
      end if;

      if not exists (
        select 1 from storage.objects
        where bucket_id = 'receipt-photos' and name = p_path
      ) then
        raise exception 'Photo file was not found. Please upload it again.';
      end if;

      if (select count(*) from public.receipt_photos where receipt_id = p_receipt_id) >= 3 then
        raise exception 'A receipt can have at most 3 photos.';
      end if;

      insert into public.receipt_photos (receipt_id, photo_path, uploaded_by)
      values (p_receipt_id, p_path, auth.uid())
      returning id into v_id;

      return v_id;
    end;
    $body$;

    revoke all on function public.add_receipt_photo(%1$s, text) from public, anon;
    grant execute on function public.add_receipt_photo(%1$s, text) to authenticated;
  $f$, v_type);
end;
$$;
