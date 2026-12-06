-- Private image bucket for profile photographs and the estate logo.
-- Run after 0001_init.sql. Paths look like:
--   {estate_id}/resident/{member_id}/avatar.jpg
--   {estate_id}/security/{member_id}/avatar.jpg
--   {estate_id}/caretaker/{member_id}/avatar.jpg
--   {estate_id}/branding/logo.png

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'estate-assets',
  'estate-assets',
  false,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set public = false, file_size_limit = 2097152,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists estate_assets_read on storage.objects;
create policy estate_assets_read on storage.objects for select to authenticated
using (
  bucket_id = 'estate-assets'
  and (storage.foldername(name))[1] = public.my_estate_id()::text
  and (
    public.my_role() = 'caretaker'
    or (storage.foldername(name))[3] = public.my_member_id()::text
    or (
      public.my_role() = 'security'
      and (storage.foldername(name))[2] in ('resident', 'security', 'caretaker', 'branding')
    )
    or (
      public.my_role() = 'resident'
      and (storage.foldername(name))[2] in ('security', 'caretaker', 'branding')
    )
  )
);

drop policy if exists estate_assets_insert on storage.objects;
create policy estate_assets_insert on storage.objects for insert to authenticated
with check (
  bucket_id = 'estate-assets'
  and (storage.foldername(name))[1] = public.my_estate_id()::text
  and (
    (
      (storage.foldername(name))[2] = public.my_role()
      and (storage.foldername(name))[3] = public.my_member_id()::text
    )
    or (
      public.my_role() = 'caretaker'
      and (storage.foldername(name))[2] = 'branding'
    )
  )
);

drop policy if exists estate_assets_update on storage.objects;
create policy estate_assets_update on storage.objects for update to authenticated
using (
  bucket_id = 'estate-assets'
  and (storage.foldername(name))[1] = public.my_estate_id()::text
  and (
    (storage.foldername(name))[3] = public.my_member_id()::text
    or (public.my_role() = 'caretaker' and (storage.foldername(name))[2] = 'branding')
  )
);
